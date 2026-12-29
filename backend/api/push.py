"""Phone notifications (Web Push). Contents are encrypted for the phone, so the push service
of Google, Apple, Mozilla or Microsoft that carries them cannot read them."""
import base64
import json
import logging
import os
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from pywebpush import WebPushException, webpush

from .models import PushSubscription

logger = logging.getLogger(__name__)
TIMEOUT = 5  # seconds
KEEP_FOR = 24 * 60 * 60  # how long the push service holds it for a phone that is off

# Phones tell us where to send. Accepting any address would let someone aim this server at others.
HOSTS = ('fcm.googleapis.com', '.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com')

_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix='push')


def is_push_service(url):
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return False
    host = parts.hostname or ''
    return (parts.scheme == 'https' and port in (None, 443) and '@' not in parts.netloc
            and any(host == h or (h[0] == '.' and host.endswith(h)) for h in HOSTS))


@lru_cache(maxsize=1)
def public_key():
    """What browsers need to subscribe. Makes the key pair on first use."""
    path = str(settings.VAPID_KEY_FILE)
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        pass
    else:
        with os.fdopen(fd, 'wb') as f:
            f.write(ec.generate_private_key(ec.SECP256R1()).private_bytes(
                serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption()))
    with open(path, 'rb') as f:
        key = serialization.load_pem_private_key(f.read(), password=None)
    point = key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(point).rstrip(b'=').decode()


def notify(kind, bodies, title, url):
    """Send each member in {member_id: text} a notification once the current change is saved.

    `kind` is the PushSubscription switch it belongs to: bills, confirm, results or comments.
    """
    def queue():
        found = PushSubscription.objects.filter(
            session__member_id__in=bodies, session__expires_at__gt=timezone.now(), **{kind: True}
        ).values('endpoint', 'p256dh', 'auth', 'session__member_id')
        by_member = {}
        for row in found:
            by_member.setdefault(row.pop('session__member_id'), []).append(row)
        for member_id, subscriptions in by_member.items():
            send_all(subscriptions, {'title': title, 'body': bodies[member_id], 'url': url})

    if bodies:
        transaction.on_commit(queue, robust=True)


def send_all(subscriptions, message):
    """In the background, so a slow push service never delays saving."""
    for subscription in subscriptions:
        _pool.submit(_send, subscription, json.dumps(message))


def _send(subscription, data):
    try:
        public_key()  # makes sure the key file exists
        webpush(
            subscription_info={'endpoint': subscription['endpoint'],
                               'keys': {'p256dh': subscription['p256dh'], 'auth': subscription['auth']}},
            data=data, vapid_private_key=str(settings.VAPID_KEY_FILE),
            vapid_claims={'sub': settings.PUSH_CONTACT}, ttl=KEEP_FOR, timeout=TIMEOUT)
    except WebPushException as e:
        if e.response is not None and e.response.status_code in (404, 410):
            # The phone turned notifications off or removed the app.
            PushSubscription.objects.filter(endpoint=subscription['endpoint']).delete()
        else:
            logger.warning('Notification not sent: %s', e)
    except Exception:
        logger.exception('Notification not sent')
    finally:
        connection.close()
