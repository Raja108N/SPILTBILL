from django.utils import timezone
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import AuthenticationFailed

from .models import MemberSession


class MemberTokenAuthentication(BaseAuthentication):
    """`Authorization: Token <token>`; request.user is the Member."""

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if not parts or parts[0].lower() != b'token':
            return None
        if len(parts) != 2:
            raise AuthenticationFailed('Please log in again.')
        token = parts[1].decode('latin-1')
        session = MemberSession.objects.select_related('member__group').filter(
            token_hash=MemberSession.hash_token(token), expires_at__gt=timezone.now()).first()
        if session is None:
            raise AuthenticationFailed('Please log in again.')
        return session.member, session

    def authenticate_header(self, request):
        return 'Token'
