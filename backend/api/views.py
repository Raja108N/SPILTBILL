import uuid
from collections import defaultdict

from django.db import transaction
from django.db.models import Prefetch, Q, Value
from django.db.models.functions import Replace, Upper
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from . import payments, push
from .activity import day, describe_changes, log, money, snapshot, title
from .ledger import bill_weights, net_balances, split_pennies, to_pennies
from .models import Category, Group, Invite, Member, MemberSession, Payment, Receipt
from .serializers import (
    CreateGroupSerializer, GroupSerializer, LookupGroupSerializer, MemberSerializer,
    PaymentSerializer, PeriodSerializer, ReceiptSerializer, RefundSerializer, check_name_free, validate_pin,
)
from .splits import apply_group_rule, clean_split, copy_to_refund

LOCKED_MESSAGE = 'Too many wrong PINs. Try again in 15 minutes.'


class Conflict(APIException):
    status_code = status.HTTP_409_CONFLICT


def error(message, code=status.HTTP_400_BAD_REQUEST):
    return Response({'error': message}, status=code)


def require_admin(request):
    if not request.user.is_admin:
        raise PermissionDenied('Only group admins can do that.')


def pounds(pennies):
    return pennies / 100


def delete_with_image(row):
    image, storage = row.image.name, row.image.storage
    row.delete()
    if image:
        storage.delete(image)


def in_period(receipts, request):
    params = PeriodSerializer(data=request.query_params)
    params.is_valid(raise_exception=True)
    period = params.validated_data
    if period:
        receipts = receipts.filter(date__month=period['month'], date__year=period['year'])
    return receipts


def groups_with_details():
    return Group.objects.prefetch_related(
        'members', 'categories', Prefetch('receipts', Receipt.objects.for_display()))


class GroupViewSet(mixins.RetrieveModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    serializer_class = GroupSerializer
    queryset = Group.objects.all()

    def get_queryset(self):
        return groups_with_details().filter(pk=self.request.user.group_id)

    def _login_response(self, member, code=status.HTTP_200_OK, **extra):
        group = groups_with_details().get(pk=member.group_id)
        return Response({
            'token': MemberSession.start(member),
            'group': GroupSerializer(group, context=self.get_serializer_context()).data,
            'member_id': member.id,
            **extra,
        }, status=code)

    # --- Before logging in ---

    @action(detail=False, methods=['post'], url_path='create', permission_classes=[AllowAny])
    def create_group(self, request):
        form = CreateGroupSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        data = form.validated_data
        with transaction.atomic():
            group = Group(name=data['name'], postcode=data['postcode'])
            group.set_pin(data['pin'])
            group.save()
            member = Member(group=group, name=data['creator_name'], is_admin=True)
            member.set_pin(data['creator_pin'])
            member.save()
            Category.objects.bulk_create(Category(group=group, name=n) for n in Category.DEFAULTS)
        return self._login_response(member, status.HTTP_201_CREATED)

    @action(detail=False, methods=['get'], permission_classes=[AllowAny])
    def lookup(self, request):
        """Find groups by postcode (spaces and case ignored) or by exact Group ID."""
        query = request.query_params.get('q', '').strip()
        if not query:
            return error('Enter a postcode or Group ID.')
        groups = Group.objects.annotate(
            compact=Replace(Upper('postcode'), Value(' '), Value(''))
        ).filter(
            Q(compact=''.join(query.upper().split())) | Q(public_id__iexact=query)
        ).prefetch_related('members').order_by('name')
        return Response(LookupGroupSerializer(groups, many=True).data)

    @action(detail=False, methods=['post'], permission_classes=[AllowAny])
    def join(self, request):
        """Log in as an existing member, or register as a new one.

        Registering, or claiming a member who has no PIN yet, needs the group PIN or an invite link.
        """
        data = request.data
        pin = str(data.get('pin') or '')
        try:
            group = Group.objects.get(pk=uuid.UUID(str(data.get('group_id'))))
            member = None
            if data.get('member_id'):
                member = group.members.get(pk=uuid.UUID(str(data['member_id'])))
        except (ValueError, Group.DoesNotExist, Member.DoesNotExist):
            raise NotFound('Group or member not found.')

        if member and member.has_pin:
            if member.is_locked:
                return error(LOCKED_MESSAGE, status.HTTP_429_TOO_MANY_REQUESTS)
            if not member.try_pin(pin):
                return error('Incorrect PIN.')
            # Groups made before the two were separate: sharing the group PIN gives away the admin's.
            return self._login_response(member, pin_is_group_pin=group.pin_matches(pin))

        validate_pin(pin)
        if data.get('invite'):
            invite = Invite.find(data['invite'])
            if not invite or invite.group_id != group.pk:
                return error('This invite link no longer works. Ask your group admin for a new one.')
        elif group.is_locked:
            return error(LOCKED_MESSAGE, status.HTTP_429_TOO_MANY_REQUESTS)
        elif not group.try_pin(str(data.get('group_pin') or '')):
            return error('Incorrect group PIN. Ask your group admin for it.')
        if group.pin_matches(pin):
            return error('Choose a PIN that is different from the group PIN.')

        if member is None:
            name = serializers.CharField(max_length=100).run_validation(data.get('name', ''))
            check_name_free(group, name)
            member = Member(group=group, name=name, split_value=group.starting_split_value)
        member.set_pin(pin)
        with transaction.atomic():
            member.save()
            log(member, 'joined')
        return self._login_response(member)

    # --- Logged in ---

    @action(detail=False, methods=['post'])
    def logout(self, request):
        request.auth.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def update(self, request, *args, **kwargs):
        require_admin(request)
        if request.data.get('pin') and request.user.pin_matches(request.data['pin']):
            return error('The group PIN is shared, so it must differ from your own PIN.')
        with transaction.atomic():
            before = self.get_object()
            response = super().update(request, *args, **kwargs)
            after = Group.objects.get(pk=before.pk)
            changes = [f'{label} {getattr(before, field) or "none"} to {getattr(after, field) or "none"}'
                       for field, label in (('name', 'name'), ('postcode', 'postcode'), ('public_id', 'Group ID'))
                       if getattr(before, field) != getattr(after, field)]
            if changes:
                log(request.user, f'changed the group: {", ".join(changes)}')
            if request.data.get('pin'):
                log(request.user, 'changed the group PIN')
        return response

    def _nets(self, group, receipts):
        return net_balances([m.id for m in group.members.all()],
                            receipts.prefetch_related('splits'))

    @action(detail=True, methods=['get'])
    def balances(self, request, pk=None):
        group = self.get_object()
        nets = self._nets(group, in_period(group.receipts.all(), request))
        return Response({str(m): pounds(n) for m, n in nets.items()})

    @action(detail=True, methods=['get'])
    def debts(self, request, pk=None):
        """Who owes whom over all months, with what is paid and waiting."""
        return Response([
            {'from': payer, 'to': receiver,
             'left': pounds(debt['left']), 'paid': pounds(debt['paid']), 'waiting': pounds(debt['waiting']),
             'months': [{'month': month, 'year': year, 'amount': pounds(amount)}
                        for year, month, amount in debt['months']]}
            for (payer, receiver), debt in payments.open_debts(self.get_object()).items()
        ])

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def split_rule(self, request, pk=None):
        """Set how bills are normally split, and update the bills that follow the rule.

        With `preview`, only report how many bills would change.
        """
        require_admin(request)
        group = Group.objects.select_for_update().get(pk=self.get_object().pk)
        members = list(group.members.all())
        method = request.data.get('method')
        values = clean_split(method, request.data.get('values'), {str(m.id) for m in members})
        preview = bool(request.data.get('preview'))
        counts = apply_group_rule(group, method, values, save=not preview)
        if not preview:
            group.split_method = method
            group.save(update_fields=['split_method'])
            for member in members:
                member.split_value = values.get(str(member.id), 0)
            Member.objects.bulk_update(members, ['split_value'])
            log(request.user, 'changed how bills are split')
        return Response(counts)

    @action(detail=True, methods=['get'])
    def available_months(self, request, pk=None):
        """Months with activity, newest first, and whether each one is settled."""
        group = self.get_object()
        member_ids = [m.id for m in group.members.all()]
        by_month = defaultdict(list)
        for receipt in group.receipts.prefetch_related('splits'):
            by_month[(receipt.date.year, receipt.date.month)].append(receipt)
        return Response([
            {'month': month, 'year': year,
             'settled': not any(net_balances(member_ids, receipts).values())}
            for (year, month), receipts in sorted(by_month.items(), reverse=True)
        ])

    @action(detail=True, methods=['get'])
    def history(self, request, pk=None):
        receipts = in_period(self.get_object().receipts.for_display(), request)
        search = request.query_params.get('search', '').strip()
        if search:
            receipts = receipts.filter(
                Q(description__icontains=search) | Q(payer__name__icontains=search))
        order = {
            'date': ('date', 'created_at'),
            'amount': ('total', '-date'),
            '-amount': ('-total', '-date'),
        }.get(request.query_params.get('sort'), ('-date', '-created_at'))
        serializer = ReceiptSerializer(receipts.order_by(*order), many=True,
                                       context=self.get_serializer_context())
        return Response(serializer.data)


class MemberViewSet(mixins.CreateModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    serializer_class = MemberSerializer
    queryset = Member.objects.all()

    def get_queryset(self):
        return Member.objects.filter(group_id=self.request.user.group_id)

    @transaction.atomic
    def perform_create(self, serializer):
        group = self.request.user.group
        member = serializer.save(group=group, split_value=group.starting_split_value)
        log(self.request.user, f'added {member.name} to the group')

    def _get_other_member(self, request):
        require_admin(request)
        member = self.get_object()
        if member.pk == request.user.pk:
            raise PermissionDenied('You cannot do that to yourself.')
        return member

    def destroy(self, request, *args, **kwargs):
        member = self._get_other_member(request)
        # Deleting cascades to receipts, which would rewrite everyone else's balances.
        if member.paid_receipts.exists() or member.receipt_splits.exists():
            return error(f'{member.name} is part of recorded expenses and cannot be removed.',
                         status.HTTP_409_CONFLICT)
        if Payment.objects.filter(Q(payer=member) | Q(receiver=member), status=Payment.Status.WAITING).exists():
            return error(f'{member.name} has a payment waiting to be confirmed.', status.HTTP_409_CONFLICT)
        # The group rule has to keep working for whoever is left.
        others = {str(m.id): m.split_value for m in member.group.members.exclude(pk=member.pk)}
        try:
            clean_split(member.group.split_method, others, others)
        except ValidationError:
            return error(f'{member.name} pays part of every bill. Change the group split first.',
                         status.HTTP_409_CONFLICT)
        with transaction.atomic():
            member.delete()
            log(request.user, f'removed {member.name} from the group')
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def dates(self, request, pk=None):
        """When someone moved in and out. Affects new bills only."""
        require_admin(request)
        member = self.get_object()
        to_date = serializers.DateField(allow_null=True).run_validation
        member.moved_in = to_date(request.data.get('moved_in') or None)
        member.moved_out = to_date(request.data.get('moved_out') or None)
        if member.moved_in and member.moved_out and member.moved_out < member.moved_in:
            raise ValidationError('The move-out date must be after the move-in date.')
        member.save(update_fields=['moved_in', 'moved_out'])
        log(request.user, f'set the dates for {member.name}: moved in {day(member.moved_in)}, '
                          f'moved out {day(member.moved_out)}')
        return Response(self.get_serializer(member).data)

    @action(detail=True, methods=['post'])
    def reset_pin(self, request, pk=None):
        """For a forgotten PIN: they pick a new one at next login, using the group PIN."""
        member = self._get_other_member(request)
        member.pin = ''
        member.failed_attempts = 0
        member.locked_until = None
        member.save()
        member.sessions.all().delete()
        log(request.user, f'reset the PIN of {member.name}')
        return Response(self.get_serializer(member).data)

    @action(detail=True, methods=['post'])
    def set_admin(self, request, pk=None):
        member = self._get_other_member(request)
        member.is_admin = serializers.BooleanField().run_validation(request.data.get('is_admin'))
        member.save()
        log(request.user, f'made {member.name} an admin' if member.is_admin
            else f'removed admin rights from {member.name}')
        return Response(self.get_serializer(member).data)

    @action(detail=False, methods=['post'])
    def change_pin(self, request):
        member = request.user
        new_pin = validate_pin(str(request.data.get('new_pin') or ''))
        if member.is_locked:
            return error(LOCKED_MESSAGE, status.HTTP_429_TOO_MANY_REQUESTS)
        if not member.try_pin(str(request.data.get('current_pin') or '')):
            return error('Your current PIN is incorrect.')
        if member.group.pin_matches(new_pin):
            return error('Choose a PIN that is different from the group PIN.')
        member.set_pin(new_pin)
        member.save()
        member.sessions.exclude(pk=request.auth.pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ReceiptViewSet(mixins.CreateModelMixin, mixins.UpdateModelMixin,
                     mixins.DestroyModelMixin, viewsets.GenericViewSet):
    serializer_class = ReceiptSerializer
    queryset = Receipt.objects.all()

    def get_queryset(self):
        return Receipt.objects.filter(group_id=self.request.user.group_id)

    def update(self, request, *args, **kwargs):
        receipt = self.get_object()
        if receipt.is_settlement:
            return error('This is part of a payment. Undo the payment instead.')
        if receipt.refund_of_id:
            return error('Refunds cannot be edited. Delete it and add it again.')
        self._check_can_change(request, receipt)
        before = snapshot(receipt)
        with transaction.atomic():
            response = super().update(request, *args, **kwargs)
            changes = describe_changes(before, snapshot(self.get_object()))
            if changes:
                log(request.user, f'changed {before["name"]}: {changes}')
        return response

    @transaction.atomic
    def perform_create(self, serializer):
        bill = serializer.save()
        actor = self.request.user
        log(actor, f'added {title(bill)} for {money(bill.total)}')
        shares = split_pennies(to_pennies(bill.total), bill_weights(bill))
        push.notify('bills', {
            m: f'{actor.name} added {title(bill)} for {money(bill.total)}. Your part is {money(share / 100)}.'
            for m, share in shares.items() if m != actor.pk
        }, bill.group.name, f'/#bill={bill.pk}')

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def refund(self, request, pk=None):
        Group.objects.select_for_update().get(pk=request.user.group_id)
        bill = self.get_object()
        form = RefundSerializer(data=request.data, context={'bill': bill})
        form.is_valid(raise_exception=True)
        refund = Receipt(group=bill.group, refund_of=bill, category=bill.category, created_by=request.user,
                         description=f'Refund: {bill.description or "Expense"}'[:255], **form.validated_data)
        copy_to_refund(bill, refund)
        log(request.user, f'added a {money(refund.total)} refund for {title(bill)}')
        return Response(self.get_serializer(refund).data, status=status.HTTP_201_CREATED)

    def perform_destroy(self, receipt):
        if receipt.is_settlement:
            raise ValidationError('This is part of a payment. Undo the payment instead.')
        self._check_can_change(self.request, receipt)
        with transaction.atomic():
            log(self.request.user, f'deleted {title(receipt)} for {money(receipt.total)}')
            delete_with_image(receipt)

    def _check_can_change(self, request, receipt):
        if receipt.created_by_id != request.user.pk and not request.user.is_admin:
            raise PermissionDenied('Only the person who added this, or an admin, can change it.')


class PaymentViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, mixins.DestroyModelMixin,
                     viewsets.GenericViewSet):
    serializer_class = PaymentSerializer
    queryset = Payment.objects.all()

    def get_queryset(self):
        return Payment.objects.filter(group_id=self.request.user.group_id).select_related('receiver')

    def _lock_group(self):
        """Payments in a group are handled one at a time, so two cannot use up the same debt."""
        return Group.objects.select_for_update().get(pk=self.request.user.group_id)

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        form = self.get_serializer(data=request.data)
        form.is_valid(raise_exception=True)
        member = request.user
        is_payer = form.validated_data['payer'] == member
        if not (is_payer or form.validated_data['receiver'] == member or member.is_admin):
            raise PermissionDenied('Only the two people involved, or an admin, can record this.')

        payment = Payment(group=self._lock_group(), created_by=member, **form.validated_data)
        try:
            payments.check_new_payment(payment)
        except payments.PaymentError as e:
            return error(str(e), status.HTTP_409_CONFLICT)
        payment.save()
        payer, receiver, amount = payment.payer, payment.receiver, money(payment.amount)
        if is_payer:
            log(member, f'recorded paying {receiver.name} {amount}')
            push.notify('confirm', {receiver.pk: f'{payer.name} says they paid you {amount}. Did it arrive?'},
                        payment.group.name, '/#settle')
        else:
            payments.confirm(payment, member)
            log(member, f'recorded {amount} from {payer.name} to {receiver.name}')
            self._tell_payer(payment, f'recorded your payment of {amount} to {receiver.name}')
        return Response(self.get_serializer(payment).data, status=status.HTTP_201_CREATED)

    def _tell_payer(self, payment, what):
        actor = self.request.user
        if payment.payer_id != actor.pk:
            push.notify('results', {payment.payer_id: f'{actor.name} {what}.'}, payment.group.name, '/#settle')

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def clear(self, request):
        """Close debts between two people that cancel out exactly."""
        members = Member.objects.filter(group_id=request.user.group_id)
        find = serializers.PrimaryKeyRelatedField(queryset=members).run_validation
        payer, receiver = find(request.data.get('payer')), find(request.data.get('receiver'))
        if not request.user.is_admin and request.user not in (payer, receiver):
            raise PermissionDenied('Only the two people involved, or an admin, can do that.')
        try:
            payment = payments.clear(self._lock_group(), payer, receiver, request.user)
        except payments.PaymentError as e:
            return error(str(e), status.HTTP_409_CONFLICT)
        log(request.user, f'cleared debts between {payer.name} and {receiver.name} that cancelled out')
        return Response(self.get_serializer(payment).data, status=status.HTTP_201_CREATED)

    def _get_payment(self, expected_status):
        self._lock_group()
        payment = self.get_object()
        if payment.status != expected_status:
            raise Conflict(f'This payment is already {payment.status}. Refresh to see the latest.')
        return payment

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def confirm(self, request, pk=None):
        payment = self._get_payment(Payment.Status.WAITING)
        if not payment.can_be_confirmed_by(request.user):
            raise PermissionDenied('Only the person who was paid, or another admin, can confirm this.')
        try:
            payments.confirm(payment, request.user)
        except payments.PaymentError as e:
            return error(str(e), status.HTTP_409_CONFLICT)
        amount = money(payment.amount)
        log(request.user, f'confirmed {amount} from {payment.payer.name} to {payment.receiver.name}')
        self._tell_payer(payment, f'confirmed your payment of {amount}')
        return Response(self.get_serializer(payment).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def reject(self, request, pk=None):
        payment = self._get_payment(Payment.Status.WAITING)
        if not payment.can_be_confirmed_by(request.user):
            raise PermissionDenied('Only the person who was paid, or another admin, can do that.')
        reason = serializers.CharField(max_length=255, allow_blank=True).run_validation(
            request.data.get('reason', ''))
        payments.reject(payment, request.user, reason)
        amount = money(payment.amount)
        log(request.user, f'marked {amount} from {payment.payer.name} to {payment.receiver.name} as not received')
        self._tell_payer(payment, f'marked your payment of {amount} as not received')
        return Response(self.get_serializer(payment).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def undo(self, request, pk=None):
        payment = self._get_payment(Payment.Status.CONFIRMED)
        if not payment.can_be_undone_by(request.user):
            raise PermissionDenied('Only the person who was paid, or an admin, can undo this.')
        if payment.method == Payment.Method.OFFSET:
            log(request.user, f'undid clearing the debts between {payment.payer.name} and {payment.receiver.name}')
            payment.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        payments.undo(payment)
        log(request.user, f'undid {money(payment.amount)} from {payment.payer.name} to {payment.receiver.name}')
        return Response(self.get_serializer(payment).data)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        """Cancel a payment that nobody has answered yet."""
        payment = self._get_payment(Payment.Status.WAITING)
        if payment.created_by_id != request.user.pk:
            raise PermissionDenied('Only the person who recorded this can cancel it.')
        log(request.user, f'cancelled {money(payment.amount)} from {payment.payer.name} to {payment.receiver.name}')
        delete_with_image(payment)
        return Response(status=status.HTTP_204_NO_CONTENT)
