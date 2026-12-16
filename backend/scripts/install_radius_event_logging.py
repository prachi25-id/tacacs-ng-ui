from pathlib import Path
import os
import pwd

site = Path("/etc/freeradius/3.0/sites-enabled/default")
module = Path("/etc/freeradius/3.0/mods-available/radius_ui_events")
enabled = Path("/etc/freeradius/3.0/mods-enabled/radius_ui_events")
event_dir = Path("/var/log/radius-events")

text = site.read_text()

module.write_text(r'''
linelog radius_ui_auth {
    filename = /var/log/radius-events/device-events.log
    permissions = 0600
    format = "AUTH|%T|%{reply:Packet-Type}|%{User-Name}|%{%{NAS-IP-Address}:-%{Packet-Src-IP-Address}}|%{%{NAS-Identifier}:-unknown}|%{%{Calling-Station-Id}:-unknown}"
}

linelog radius_ui_authz {
    filename = /var/log/radius-events/device-events.log
    permissions = 0600
    format = "AUTHZ|%T|%{User-Name}|%{%{NAS-IP-Address}:-%{Packet-Src-IP-Address}}|%{%{NAS-Identifier}:-unknown}|%{%{Calling-Station-Id}:-unknown}|%{%{reply:Service-Type}:-}|%{%{reply:Aruba-Priv-Admin-User}:-}"
}

linelog radius_ui_acct {
    filename = /var/log/radius-events/device-events.log
    permissions = 0600
    format = "ACCT|%T|%{Acct-Status-Type}|%{User-Name}|%{%{NAS-IP-Address}:-%{Packet-Src-IP-Address}}|%{%{NAS-Identifier}:-unknown}|%{%{Calling-Station-Id}:-unknown}|%{%{Acct-Session-Id}:-unknown}|%{%{Acct-Session-Time}:-0}"
}
''')

if not enabled.exists() and not enabled.is_symlink():
    enabled.symlink_to("../mods-available/radius_ui_events")

if "radius_ui_acct" not in text:
    if "accounting {\n" not in text:
        raise RuntimeError("Could not find accounting section")
    text = text.replace(
        "accounting {\n",
        "accounting {\n        radius_ui_acct\n",
        1,
    )

if "radius_ui_auth" not in text:
    if "post-auth {\n" not in text:
        raise RuntimeError("Could not find post-auth section")
    text = text.replace(
        "post-auth {\n",
        "post-auth {\n        radius_ui_auth\n",
        1,
    )

    reject = "Post-Auth-Type REJECT {\n"
    if reject not in text:
        raise RuntimeError("Could not find Post-Auth-Type REJECT section")
    text = text.replace(
        reject,
        reject + "                radius_ui_auth\n",
        1,
    )


if "radius_ui_authz" not in text:
    if "post-auth {\n" not in text:
        raise RuntimeError("Could not find post-auth section")
    text = text.replace(
        "post-auth {\n",
        "post-auth {\n        radius_ui_authz\n",
        1,
    )

site.write_text(text)

event_dir.mkdir(parents=True, exist_ok=True)
freerad = pwd.getpwnam("freerad")
os.chown(event_dir, freerad.pw_uid, freerad.pw_gid)
os.chmod(event_dir, 0o750)

print("RADIUS device-event logging installed.")
