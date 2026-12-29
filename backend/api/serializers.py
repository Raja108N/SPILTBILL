import re
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import serializers

from .ledger import bill_weights, split_pennies, to_pennies
from .models import Category, Group, Member, Payment, Receipt, ReceiptSplit, SplitMethod
from .splits import clean_period, clean_split, member_rule, save_splits, saved_split, sync_refunds

MAX_IMAGE_BYTES = 10 * 1024 * 1024


def validate_pin(value):
    if not re.fullmatch(r'[0-9]{4}', value):
        raise serializers.ValidationError('PIN must be 4 digits.')
    return value


def validate_past_date(value):
    # One day of slack for people whose clock is ahead of the server.
    if value > timezone.localdate() + timedelta(days=1):
        raise serializers.ValidationError('Date cannot be in the future.')


def validate_image_size(image):
    if image and image.size > MAX_IMAGE_BYTES:
        raise serializers.ValidationError('Image must be smaller than 10 MB.')


def refunded(bill):
    return bill.refunds.aggregate(sum=Sum('total'))['sum'] or Decimal(0)


class PinField(serializers.CharField):
    def __init__(self, **kwargs):
        super().__init__(write_only=True, validators=[validate_pin], **kwargs)


def check_name_free(group, name):
    if group.members.filter(name__iexact=name).exists():
        raise serializers.ValidationError({'name': 'Someone in this group already uses that name.'})


class MemberSerializer(serializers.ModelSerializer):
    has_pin = serializers.BooleanField(read_only=True)
    split_value = serializers.FloatField(read_only=True)

    class Meta:
        model = Member
        fields = ['id', 'name', 'is_admin', 'has_pin', 'split_value', 'joined_at', 'moved_in', 'moved_out']
        read_only_fields = ['is_admin', 'moved_in', 'moved_out']

    def validate(self, attrs):
        check_name_free(self.context['request'].user.group, attrs['name'])
        return attrs


class ReceiptSplitSerializer(serializers.ModelSerializer):
    class Meta:
        model = ReceiptSplit
        fields = ['member', 'weight', 'is_rest', 'days']


class ReceiptSerializer(serializers.ModelSerializer):
    splits = ReceiptSplitSerializer(many=True, read_only=True)
    # {'method': 'group'}, or {'method': 'percent', 'values': {member_id: 50, ...}}.
    # Either can add 'period': {'start', 'end', 'days': {member_id: 10}} to share by days.
    # JSONField, because receipts arrive as multipart forms and this comes as a JSON string.
    split_data = serializers.JSONField(write_only=True)
    comment_count = serializers.SerializerMethodField()
    total = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=Decimal('0.01'))

    class Meta:
        model = Receipt
        fields = ['id', 'payer', 'total', 'description', 'image', 'date',
                  'is_settlement', 'payment', 'created_by', 'created_at',
                  'split_method', 'is_custom_split', 'splits', 'split_data',
                  'category', 'refund_of', 'period_start', 'period_end', 'comment_count']
        read_only_fields = ['is_settlement', 'payment', 'created_by', 'split_method', 'is_custom_split',
                            'refund_of', 'period_start', 'period_end']
        extra_kwargs = {'date': {'validators': [validate_past_date]},
                        'image': {'validators': [validate_image_size]}}

    @property
    def group(self):
        return self.context['request'].user.group

    def validate_payer(self, payer):
        if payer.group_id != self.group.id:
            raise serializers.ValidationError('Payer is not in this group.')
        return payer

    def validate(self, attrs):
        total = attrs.get('total', getattr(self.instance, 'total', None))
        split = attrs.pop('split_data', None)
        if self.instance and total < refunded(self.instance):
            raise serializers.ValidationError('The total cannot be less than what was refunded.')
        members = list(self.group.members.all())
        member_ids = {str(m.id) for m in members}
        if split is None:
            if self.instance.split_method == SplitMethod.EXACT and total != self.instance.total:
                # Fine if somebody pays the rest; otherwise the amounts no longer add up.
                attrs['raw_split'] = clean_split(
                    SplitMethod.EXACT, saved_split(self.instance), member_ids, total)
            return attrs
        if not isinstance(split, dict):
            raise serializers.ValidationError('Choose how to split.')

        period = split.get('period')
        start, end, days = clean_period(period, members) if period else (None, None, {})
        attrs.update(period_start=start, period_end=end, days=days)
        if split.get('method') == 'group':
            attrs['split_method'] = self.group.split_method
            attrs['is_custom_split'] = False
            if period:
                # Leave out people who were not living there, unless someone set their days by hand.
                members = [m for m in members if days[str(m.id)] or m.days_there(start, end)]
                attrs['raw_split'] = member_rule(members)
            else:
                attrs['raw_split'] = member_rule(
                    members, attrs.get('date') or getattr(self.instance, 'date', timezone.localdate()))
        else:
            if period and split.get('method') == SplitMethod.EXACT:
                raise serializers.ValidationError('Exact amounts cannot be split by days.')
            attrs['raw_split'] = clean_split(
                split.get('method'), split.get('values'), member_ids, total)
            attrs['split_method'] = split['method']
            attrs['is_custom_split'] = True
        return attrs

    def validate_category(self, category):
        if category and category.group_id != self.group.id:
            raise serializers.ValidationError('Category is not in this group.')
        return category

    def get_comment_count(self, receipt):
        # Lists count them all in one query; see Receipt.objects.for_display().
        counted = getattr(receipt, 'comment_total', None)
        return receipt.comments.count() if counted is None else counted

    def to_representation(self, receipt):
        data = super().to_representation(receipt)
        shares = split_pennies(to_pennies(receipt.total), bill_weights(receipt))
        for split, row in zip(data['splits'], receipt.splits.all()):
            split['amount'] = shares.get(row.member_id, 0) / 100
        return data

    @transaction.atomic
    def create(self, validated_data):
        raw_split = validated_data.pop('raw_split')
        days = validated_data.pop('days')
        receipt = Receipt.objects.create(
            group=self.group, created_by=self.context['request'].user, **validated_data)
        save_splits(receipt, raw_split, days)
        return receipt

    def update(self, receipt, validated_data):
        raw_split = validated_data.pop('raw_split', None)
        days = validated_data.pop('days', None)
        old_image = receipt.image.name if receipt.image else None
        with transaction.atomic():
            receipt = super().update(receipt, validated_data)
            if raw_split is not None:
                save_splits(receipt, raw_split, days)
            sync_refunds(receipt)
        if old_image and (not receipt.image or receipt.image.name != old_image):
            Receipt._meta.get_field('image').storage.delete(old_image)
        return Receipt.objects.get(pk=receipt.pk)


class RefundSerializer(serializers.Serializer):
    """Money back on the bill in context['bill']."""
    total = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=Decimal('0.01'))
    date = serializers.DateField(validators=[validate_past_date])
    payer = serializers.PrimaryKeyRelatedField(queryset=Member.objects.all())

    def validate_payer(self, payer):
        if payer.group_id != self.context['bill'].group_id:
            raise serializers.ValidationError('Payer is not in this group.')
        return payer

    def validate(self, attrs):
        bill = self.context['bill']
        if bill.is_settlement or bill.refund_of_id:
            raise serializers.ValidationError('Only bills can be refunded.')
        left = bill.total - refunded(bill)
        if attrs['total'] > left:
            raise serializers.ValidationError(
                f'Up to £{left:.2f} of this bill can still be refunded.' if left
                else 'This bill has already been refunded in full.')
        return attrs


class CategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ['id', 'name']

    def validate_name(self, name):
        taken = Category.objects.filter(group=self.context['request'].user.group, name__iexact=name)
        if taken.exclude(pk=getattr(self.instance, 'pk', None)).exists():
            raise serializers.ValidationError('There is already a category with that name.')
        return name


class GroupSerializer(serializers.ModelSerializer):
    """The whole group, for logged-in members only. PINs can be written, never read."""
    members = MemberSerializer(many=True, read_only=True)
    receipts = ReceiptSerializer(many=True, read_only=True)
    categories = CategorySerializer(many=True, read_only=True)
    features = serializers.SerializerMethodField()
    pin = PinField(required=False)

    class Meta:
        model = Group
        fields = ['id', 'public_id', 'name', 'postcode', 'pin', 'split_method',
                  'created_at', 'members', 'receipts', 'categories', 'features']
        read_only_fields = ['split_method']

    def get_features(self, group):
        return {'pay_details': settings.ENABLE_PAY_DETAILS}

    def validate_public_id(self, value):
        if not re.fullmatch(r'[A-Za-z0-9_-]{3,100}', value):
            raise serializers.ValidationError(
                'Group ID needs at least 3 characters: letters, numbers, - and _ only.')
        if Group.objects.filter(public_id__iexact=value).exclude(pk=getattr(self.instance, 'pk', None)).exists():
            raise serializers.ValidationError('This Group ID is already taken.')
        return value

    def validate_postcode(self, value):
        return ' '.join(value.upper().split())

    def update(self, group, validated_data):
        pin = validated_data.pop('pin', None)
        if pin:
            group.set_pin(pin)
        return super().update(group, validated_data)


class CreateGroupSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    postcode = serializers.CharField(max_length=20)
    pin = PinField()
    creator_name = serializers.CharField(max_length=100)
    creator_pin = PinField()

    def validate_postcode(self, value):
        return ' '.join(value.upper().split())

    def validate(self, attrs):
        if attrs['pin'] == attrs['creator_pin']:
            raise serializers.ValidationError(
                {'creator_pin': 'Choose a different PIN from the group PIN, which you will share.'})
        return attrs


class LookupMemberSerializer(serializers.ModelSerializer):
    has_pin = serializers.BooleanField(read_only=True)

    class Meta:
        model = Member
        fields = ['id', 'name', 'has_pin']


class LookupGroupSerializer(serializers.ModelSerializer):
    """What someone can see before logging in: just enough to pick who they are."""
    members = LookupMemberSerializer(many=True, read_only=True)

    class Meta:
        model = Group
        fields = ['id', 'name', 'members']


class PeriodSerializer(serializers.Serializer):
    month = serializers.IntegerField(min_value=1, max_value=12, required=False)
    year = serializers.IntegerField(min_value=1970, max_value=9999, required=False)

    def validate(self, attrs):
        if ('month' in attrs) != ('year' in attrs):
            raise serializers.ValidationError('Send month and year together.')
        return attrs


class PaymentSerializer(serializers.ModelSerializer):
    amount = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=Decimal('0.01'))
    paid_on = serializers.DateField(required=False, validators=[validate_past_date])
    image = serializers.ImageField(required=False, allow_null=True, validators=[validate_image_size])
    # What the person asking may do with it now.
    can_confirm = serializers.SerializerMethodField()
    can_cancel = serializers.SerializerMethodField()
    can_undo = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = ['id', 'payer', 'receiver', 'amount', 'status', 'method', 'note', 'paid_on', 'image',
                  'reason', 'created_by', 'created_at', 'decided_by', 'decided_at',
                  'can_confirm', 'can_cancel', 'can_undo']
        read_only_fields = ['status', 'reason', 'created_by', 'decided_by', 'decided_at']

    @property
    def member(self):
        return self.context['request'].user

    def get_can_confirm(self, payment):
        return payment.status == Payment.Status.WAITING and payment.can_be_confirmed_by(self.member)

    def get_can_cancel(self, payment):
        return payment.status == Payment.Status.WAITING and payment.created_by_id == self.member.pk

    def get_can_undo(self, payment):
        return payment.status == Payment.Status.CONFIRMED and payment.can_be_undone_by(self.member)

    def validate_method(self, method):
        if method == Payment.Method.OFFSET:
            raise serializers.ValidationError('Choose how it was paid.')
        return method

    def validate(self, attrs):
        if {attrs['payer'].group_id, attrs['receiver'].group_id} != {self.member.group_id}:
            raise serializers.ValidationError('Both people must be in this group.')
        if attrs['payer'] == attrs['receiver']:
            raise serializers.ValidationError('Choose two different people.')
        return attrs
