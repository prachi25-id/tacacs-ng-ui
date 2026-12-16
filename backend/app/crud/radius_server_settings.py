from datetime import datetime, timezone

from sqlmodel import Session

from app.models import (
    RadiusServerSetting,
    RadiusServerSettingPublic,
    RadiusServerSettingUpdate,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_server_settings(*, session: Session) -> RadiusServerSetting:
    setting = session.get(RadiusServerSetting, 1)
    if not setting:
        setting = RadiusServerSetting(id=1)
        session.add(setting)
        session.flush()
    return setting


def update_server_settings(
    *, session: Session, settings_in: RadiusServerSettingUpdate
) -> RadiusServerSetting:
    setting = get_server_settings(session=session)
    data = settings_in.model_dump(exclude_unset=True)
    for field, value in data.items():
        if value is not None:
            setattr(setting, field, value)
    setting.updated_at = _utc_now()
    session.add(setting)
    session.flush()
    return setting


def to_public(setting: RadiusServerSetting) -> RadiusServerSettingPublic:
    return RadiusServerSettingPublic(
        id=setting.id,
        auth_port=setting.auth_port,
        acct_port=setting.acct_port,
        auth_methods=setting.auth_methods,
        interim_interval=setting.interim_interval,
        max_requests=setting.max_requests,
        log_auth=setting.log_auth,
        log_auth_badpass=setting.log_auth_badpass,
        log_auth_goodpass=setting.log_auth_goodpass,
        log_level=setting.log_level,
        created_at=setting.created_at,
        updated_at=setting.updated_at,
    )
