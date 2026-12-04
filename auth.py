"""Username/password authentication with PBKDF2 hashing, rate limiting, and session rotation."""
import hashlib
import hmac
import ipaddress
import math
import secrets
import logging
import threading
import time
from functools import wraps
from flask import request, jsonify, session, redirect

logger = logging.getLogger(__name__)

# Brute-force protection: max failed attempts per IP within the sliding window
LOGIN_MAX_ATTEMPTS = 5
LOGIN_WINDOW_SECONDS = 300    # 5-minute window
LOGIN_LOCKOUT_SECONDS = 300   # 5-minute lockout after exceeding max attempts
_MAX_TRACKED_IPS = 4096

_DUMMY_SALT = "0" * 64
_rate_lock = threading.Lock()
# Maps client_ip -> {"fails": [monotonic_ts, ...], "locked_until": monotonic_ts}
_login_attempts: dict[str, dict] = {}
_settings_model = None


def _is_trusted_proxy(addr: str | None) -> bool:
    """Return True if *addr* is loopback or RFC1918/private (e.g. Caddy, cloudflared, Docker)."""
    if not addr:
        return False
    try:
        ip = ipaddress.ip_address(addr.strip())
        return ip.is_loopback or ip.is_private
    except ValueError:
        return False


def _client_ip() -> str:
    """Resolve the real client IP when behind Cloudflare Tunnel or Caddy."""
    remote = request.remote_addr or "unknown"
    if _is_trusted_proxy(remote):
        cf_ip = (request.headers.get("CF-Connecting-IP") or "").strip()
        if cf_ip:
            return cf_ip
        xff = (request.headers.get("X-Forwarded-For") or "").strip()
        if xff:
            first = xff.split(",")[0].strip()
            if first:
                return first
    return remote


def _check_rate_limit(ip: str) -> int:
    """Return remaining lockout seconds if *ip* is currently locked out, else 0."""
    now = time.monotonic()
    with _rate_lock:
        entry = _login_attempts.get(ip)
        if not entry:
            return 0
        locked_until = entry.get("locked_until", 0.0)
        if locked_until > now:
            return max(1, math.ceil(locked_until - now))
        # Prune expired timestamps
        cutoff = now - LOGIN_WINDOW_SECONDS
        entry["fails"] = [t for t in entry.get("fails", []) if t > cutoff]
        if not entry["fails"] and locked_until <= now:
            _login_attempts.pop(ip, None)
        return 0


def _record_login_failure(ip: str) -> int:
    """Record a failed login for *ip*. Returns lockout seconds if newly locked, else 0."""
    now = time.monotonic()
    cutoff = now - LOGIN_WINDOW_SECONDS
    with _rate_lock:
        # Guard memory against distributed IP floods
        if len(_login_attempts) >= _MAX_TRACKED_IPS and ip not in _login_attempts:
            stale = [
                k for k, v in _login_attempts.items()
                if v.get("locked_until", 0.0) <= now
                and not any(t > cutoff for t in v.get("fails", []))
            ]
            for k in stale:
                _login_attempts.pop(k, None)
            if len(_login_attempts) >= _MAX_TRACKED_IPS:
                _login_attempts.clear()

        entry = _login_attempts.setdefault(ip, {"fails": [], "locked_until": 0.0})
        fails = [t for t in entry["fails"] if t > cutoff]
        fails.append(now)
        entry["fails"] = fails
        if len(fails) >= LOGIN_MAX_ATTEMPTS:
            entry["locked_until"] = now + LOGIN_LOCKOUT_SECONDS
            entry["fails"] = []
            logger.warning("Locked out login attempts from %s for %ds", ip, LOGIN_LOCKOUT_SECONDS)
            return LOGIN_LOCKOUT_SECONDS
        return 0


def _clear_login_failures(ip: str) -> None:
    with _rate_lock:
        _login_attempts.pop(ip, None)


def _hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 260_000).hex()


def is_first_run(settings_model) -> bool:
    """Return True if no account has been created yet."""
    return not settings_model.get("auth_password_hash")


def check_credentials(username: str, password: str, settings_model) -> bool:
    stored_user = settings_model.get("auth_username")
    stored_hash = settings_model.get("auth_password_hash")
    stored_salt = settings_model.get("auth_password_salt")

    if not (stored_hash and stored_salt and stored_user):
        _hash_password(password, _DUMMY_SALT)
        return False

    user_ok = hmac.compare_digest(username.strip().lower(), stored_user.strip().lower())
    # Always compute PBKDF2 hash so invalid usernames don't return faster than valid ones
    computed = _hash_password(password, stored_salt)
    pass_ok = hmac.compare_digest(computed, stored_hash)
    return user_ok and pass_ok


def set_password(username: str, password: str, settings_model) -> str:
    """Hash and store new credentials and rotate session version."""
    salt = secrets.token_hex(32)
    hashed = _hash_password(password, salt)
    session_version = secrets.token_hex(16)
    settings_model.set("auth_username", username)
    settings_model.set("auth_password_hash", hashed)
    settings_model.set("auth_password_salt", salt)
    settings_model.set("auth_session_version", session_version)
    return session_version


def _is_session_valid(settings_model=None) -> bool:
    if not session.get("authenticated"):
        return False
    model = settings_model or _settings_model
    if model is not None:
        current_sv = model.get("auth_session_version")
        if current_sv and session.get("sv") != current_sv:
            session.clear()
            return False
    return True


def login_required(f):
    """Decorator: require an authenticated, non-revoked session for API routes."""
    @wraps(f)
    def decorated(*args, **kwargs):
        if not _is_session_valid():
            if request.path.startswith("/api/"):
                return jsonify({"error": "Unauthorized"}), 401
            return redirect("/login")
        return f(*args, **kwargs)
    return decorated


def register_auth_routes(app, Settings):
    """Register login/logout/setup routes on the Flask app."""
    global _settings_model
    _settings_model = Settings

    def _start_session(username: str, session_version: str | None = None):
        session.clear()
        session["authenticated"] = True
        session["username"] = username
        sv = session_version or Settings.get("auth_session_version")
        if sv:
            session["sv"] = sv
        session.permanent = True

    @app.route("/api/auth/setup", methods=["POST"])
    def api_setup():
        if not is_first_run(Settings):
            return jsonify({"error": "Setup already complete"}), 403
        data = request.get_json(silent=True) or {}
        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        if not username:
            return jsonify({"error": "Username is required"}), 400
        if len(password) < 8:
            return jsonify({"error": "Password must be at least 8 characters"}), 400
        if len(password) > 256:
            return jsonify({"error": "Password must be 256 characters or fewer"}), 400
        sv = set_password(username, password, Settings)
        _start_session(username, sv)
        return jsonify({"success": True})

    @app.route("/api/auth/login", methods=["POST"])
    def api_login():
        if is_first_run(Settings):
            return jsonify({"error": "No account configured. Please complete setup."}), 403
        ip = _client_ip()
        retry_after = _check_rate_limit(ip)
        if retry_after:
            mins = max(1, math.ceil(retry_after / 60))
            resp = jsonify({
                "error": f"Too many failed login attempts. Try again in {mins} minute{'s' if mins != 1 else ''}."
            })
            resp.status_code = 429
            resp.headers["Retry-After"] = str(retry_after)
            return resp

        data = request.get_json(silent=True) or {}
        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        if check_credentials(username, password, Settings):
            _clear_login_failures(ip)
            _start_session(Settings.get("auth_username") or username)
            return jsonify({"success": True})

        lockout = _record_login_failure(ip)
        if lockout:
            mins = max(1, math.ceil(lockout / 60))
            resp = jsonify({
                "error": f"Too many failed login attempts. Try again in {mins} minute{'s' if mins != 1 else ''}."
            })
            resp.status_code = 429
            resp.headers["Retry-After"] = str(lockout)
            return resp
        return jsonify({"error": "Invalid username or password"}), 401

    @app.route("/api/auth/logout", methods=["POST"])
    def api_logout():
        session.clear()
        return jsonify({"success": True})

    @app.route("/api/auth/status", methods=["GET"])
    def api_auth_status():
        authed = _is_session_valid(Settings)
        return jsonify({
            "authenticated": authed,
            "username": session.get("username") if authed else None,
            "first_run": is_first_run(Settings),
        })

    @app.route("/api/auth/change-password", methods=["POST"])
    @login_required
    def api_change_password():
        data = request.get_json(silent=True) or {}
        current = data.get("current_password", "")
        new_pass = data.get("new_password", "")
        username = session.get("username", "")
        if not check_credentials(username, current, Settings):
            return jsonify({"error": "Current password incorrect"}), 403
        if len(new_pass) < 8:
            return jsonify({"error": "Password must be at least 8 characters"}), 400
        if len(new_pass) > 256:
            return jsonify({"error": "Password must be 256 characters or fewer"}), 400
        sv = set_password(username, new_pass, Settings)
        # Keep the current session valid while invalidating all other sessions
        _start_session(username, sv)
        return jsonify({"success": True})
