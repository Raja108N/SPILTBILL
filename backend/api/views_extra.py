"""Comments, the activity log, categories, budgets, invites, payment details and notifications."""
import re
from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from . import payments, push
from .activity import log, money, title
from .models import (
    Activity, Budget, Category, Comment, Group, Invite, Member, PayDetails, PushSubscription, Receipt,
)
from .serializers import CategorySerializer, LookupGroupSerializer
from .views import error, require_admin


def check_own_group(request, pk):
    if pk != request.user.group_id:
        raise Http404


# --- Comments ---

class CommentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Comment
        fields = ['id', 'author', 'author_name', 'text', 'created_at']
        read_only_fields = ['author', 'author_name']


class CommentsView(APIView):
    def get_bill(self, request, pk):
        return get_object_or_404(Receipt, pk=pk, group_id=request.user.group_id, is_settlement=False)

    def get(self, request, pk):
        return Response(CommentSerializer(self.get_bill(request, pk).comments.all(), many=True).data)

    @transaction.atomic
    def post(self, request, pk):
        bill, actor = self.get_bill(request, pk), request.user
        form = CommentSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        comment = form.save(receipt=bill, author=actor, author_name=actor.name)
        follow = {bill.created_by_id, bill.payer_id, *bill.comments.values_list('author_id', flat=True)}
        text = comment.text if len(comment.text) <= 120 else f'{comment.text[:117]}...'
        push.notify('comments', {m: f'{actor.name} on {title(bill)}: {text}' for m in follow - {actor.pk, None}},
                    bill.group.name, f'/#bill={bill.pk}')
        return Response(CommentSerializer(comment).data, status=status.HTTP_201_CREATED)


class CommentViewSet(mixins.DestroyModelMixin, viewsets.GenericViewSet):
    queryset = Comment.objects.all()

    def get_queryset(self):
        return Comment.objects.filter(receipt__group_id=self.request.user.group_id)

    def perform_destroy(self, comment):
        if comment.author_id != self.request.user.pk and not self.request.user.is_admin:
            raise PermissionDenied('Only the person who wrote this, or an admin, can delete it.')
        comment.delete()


# --- Activity ---

class ActivitySerializer(serializers.ModelSerializer):
    class Meta:
        model = Activity
        fields = ['id', 'member_name', 'text', 'created_at']


class ActivityView(APIView):
    PAGE = 50

    def get(self, request, pk):
        """Newest first. `next` is the `before` value for the following page."""
        check_own_group(request, pk)
        rows = Activity.objects.filter(group_id=pk)
        if request.query_params.get('before'):
            rows = rows.filter(pk__lt=serializers.IntegerField().run_validation(request.query_params['before']))
        rows = list(rows[:self.PAGE + 1])
        page = rows[:self.PAGE]
        return Response({'results': ActivitySerializer(page, many=True).data,
                         'next': page[-1].pk if len(rows) > self.PAGE else None})


# --- Categories and budgets ---

class CategoryViewSet(mixins.CreateModelMixin, mixins.UpdateModelMixin, mixins.DestroyModelMixin,
                      viewsets.GenericViewSet):
    serializer_class = CategorySerializer
    queryset = Category.objects.all()

    def get_queryset(self):
        return Category.objects.filter(group_id=self.request.user.group_id)

    @transaction.atomic
    def perform_create(self, serializer):
        require_admin(self.request)
        category = serializer.save(group=self.request.user.group)
        log(self.request.user, f'added the category {category.name}')

    @transaction.atomic
    def perform_update(self, serializer):
        require_admin(self.request)
        old = serializer.instance.name
        category = serializer.save()
        if category.name != old:
            log(self.request.user, f'renamed the category {old} to {category.name}')

    @transaction.atomic
    def perform_destroy(self, category):
        require_admin(self.request)
        log(self.request.user, f'removed the category {category.name}')
        category.delete()


class BudgetsView(APIView):
    def get(self, request):
        """The group's budgets, then the person's own."""
        member = request.user
        rows = [*Budget.objects.filter(group_id=member.group_id, member=None),
                *Budget.objects.filter(member=member)]
        return Response([{'scope': 'me' if b.member_id else 'group', 'category': b.category_id,
                          'amount': float(b.amount)} for b in rows])

    @transaction.atomic
    def put(self, request):
        """Set one budget, or remove it by sending no amount."""
        member, scope = request.user, request.data.get('scope')
        if scope not in ('group', 'me'):
            raise ValidationError('Choose whose budget this is.')
        if scope == 'group':
            require_admin(request)
        group = Group.objects.select_for_update().get(pk=member.group_id)
        category = serializers.PrimaryKeyRelatedField(
            queryset=group.categories.all(), allow_null=True).run_validation(request.data.get('category'))
        amount = serializers.DecimalField(
            max_digits=10, decimal_places=2, min_value=Decimal('0.01'), allow_null=True
        ).run_validation(request.data.get('amount'))

        which = {'group': group, 'member': member if scope == 'me' else None, 'category': category}
        if amount is None:
            Budget.objects.filter(**which).delete()
        else:
            Budget.objects.update_or_create(**which, defaults={'amount': amount})
        if scope == 'group':
            name = f'{category.name} budget' if category else 'overall budget'
            log(member, f'set the {name} to {money(amount)} a month' if amount else f'removed the {name}')
        return self.get(request)


# --- Invites ---

class InviteView(APIView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        check_own_group(request, kwargs['pk'])
        require_admin(request)

    def get(self, request, pk):
        """Only the end date: the link itself is not stored, so it can only be shown when made."""
        invite = Invite.objects.filter(group_id=pk).first()
        return Response({'expires_at': invite.expires_at if invite and not invite.has_expired else None})

    @transaction.atomic
    def post(self, request, pk):
        token, invite = Invite.start(request.user.group)
        log(request.user, 'made an invite link')
        return Response({'token': token, 'expires_at': invite.expires_at}, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def delete(self, request, pk):
        if Invite.objects.filter(group_id=pk).delete()[0]:
            log(request.user, 'cancelled the invite link')
        return Response(status=status.HTTP_204_NO_CONTENT)


class InvitedView(APIView):
    """The group behind an invite link, for someone who has not logged in."""
    permission_classes = [AllowAny]

    def post(self, request):
        invite = Invite.find(request.data.get('token') or '')
        if not invite:
            return error('This invite link no longer works. Ask your group admin for a new one.',
                         status.HTTP_404_NOT_FOUND)
        return Response(LookupGroupSerializer(invite.group).data)


# --- Payment details ---

class PayDetailsSerializer(serializers.ModelSerializer):
    sort_code = serializers.CharField(allow_blank=True, required=False)
    account_number = serializers.CharField(allow_blank=True, required=False)

    class Meta:
        model = PayDetails
        fields = ['account_name', 'sort_code', 'account_number', 'link', 'updated_at']

    def _digits(self, value, length, name):
        value = re.sub(r'[\s-]', '', value)
        if value and not re.fullmatch(rf'[0-9]{{{length}}}', value):
            raise serializers.ValidationError(f'{name} must be {length} digits.')
        return value

    def validate_sort_code(self, value):
        return self._digits(value, 6, 'Sort code')

    def validate_account_number(self, value):
        return self._digits(value, 8, 'Account number')

    def validate_link(self, value):
        if value and not value.lower().startswith('https://'):
            raise serializers.ValidationError('The payment link must start with https://')
        return value

    def validate(self, attrs):
        if bool(attrs.get('sort_code')) != bool(attrs.get('account_number')):
            raise serializers.ValidationError('Enter both the sort code and the account number.')
        return attrs


class PayDetailsView(APIView):
    """/members/pay_details/ is your own; /members/<id>/pay_details/ is someone you owe."""

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not settings.ENABLE_PAY_DETAILS:
            raise Http404

    def get(self, request, pk=None):
        member = get_object_or_404(Member, pk=pk or request.user.pk, group_id=request.user.group_id)
        if member != request.user:
            debt = payments.open_debts(member.group).get((request.user.pk, member.pk))
            if not debt or not debt['left']:
                raise PermissionDenied('You can only see this while you owe them money.')
        return Response(PayDetailsSerializer(PayDetails.objects.filter(member=member).first()).data)

    @transaction.atomic
    def put(self, request):
        details = PayDetails.objects.filter(member=request.user).first()
        form = PayDetailsSerializer(details, data=request.data)
        form.is_valid(raise_exception=True)
        values = {field: form.validated_data.get(field, '') for field in
                  ('account_name', 'sort_code', 'account_number', 'link')}
        if any(values.values()):
            if details is None or any(getattr(details, f) != v for f, v in values.items()):
                PayDetails.objects.update_or_create(member=request.user, defaults=values)
                log(request.user, 'updated their payment details')
        elif details:
            details.delete()
            log(request.user, 'removed their payment details')
        return self.get(request)


# --- Notifications ---

class PushView(APIView):
    """Notifications for the phone this login is on."""
    SWITCHES = ('bills', 'confirm', 'results', 'comments')

    def get(self, request):
        row = PushSubscription.objects.filter(session=request.auth).first()
        return Response({'public_key': push.public_key(),
                         'subscription': row and {s: getattr(row, s) for s in self.SWITCHES}})

    @transaction.atomic
    def put(self, request):
        text = serializers.CharField(max_length=1000).run_validation
        subscription = request.data.get('subscription')
        if not isinstance(subscription, dict) or not isinstance(subscription.get('keys'), dict):
            raise ValidationError('This browser did not allow notifications.')
        endpoint = text(subscription.get('endpoint'))
        if not push.is_push_service(endpoint):
            raise ValidationError('This browser uses a notification service we do not know.')
        # The same phone may have been used by someone else before.
        PushSubscription.objects.filter(endpoint=endpoint).exclude(session=request.auth).delete()
        PushSubscription.objects.update_or_create(session=request.auth, defaults={
            'endpoint': endpoint,
            'p256dh': text(subscription['keys'].get('p256dh'))[:200],
            'auth': text(subscription['keys'].get('auth'))[:100],
            **{s: bool(request.data.get(s, True)) for s in self.SWITCHES}})
        return self.get(request)

    def delete(self, request):
        PushSubscription.objects.filter(session=request.auth).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
