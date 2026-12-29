import hashlib
import os
import secrets
import uuid
from datetime import timedelta

from django.contrib.auth.hashers import check_password, make_password
from django.db import models
from django.db.models import Count, F
from django.utils import timezone

# No 0/O or 1/I, so an ID can be read out loud.
ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


class SplitMethod(models.TextChoices):
    EQUAL = 'equal'
    SHARES = 'shares'
    PERCENT = 'percent'
    EXACT = 'exact'  # pounds; for single bills only


def generate_public_id():
    return ''.join(secrets.choice(ID_ALPHABET) for _ in range(8))


def receipt_image_path(instance, filename):
    """Images are fetched by plain <img> tags, so the name must be unguessable."""
    return f'receipts/{_random_name(filename)}'


def payment_image_path(instance, filename):
    return f'payments/{_random_name(filename)}'


def _random_name(filename):
    return uuid.uuid4().hex + os.path.splitext(filename)[1].lower()


class PinProtected(models.Model):
    """A hashed 4-digit PIN with a lockout, since 10,000 options are quick to try."""
    MAX_ATTEMPTS = 5
    LOCKOUT = timedelta(minutes=15)

    pin = models.CharField(max_length=128, blank=True, default='')
    failed_attempts = models.PositiveIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)

    class Meta:
        abstract = True

    @property
    def has_pin(self):
        return bool(self.pin)

    @property
    def is_locked(self):
        return bool(self.locked_until and self.locked_until > timezone.now())

    def set_pin(self, raw):
        self.pin = make_password(raw)
        self.failed_attempts = 0
        self.locked_until = None

    def pin_matches(self, raw):
        return self.has_pin and check_password(str(raw), self.pin)

    def try_pin(self, raw):
        """Check a PIN and record the outcome. Callers must check is_locked first."""
        row = type(self).objects.filter(pk=self.pk)
        if self.pin_matches(raw):
            row.update(failed_attempts=0, locked_until=None)
            return True
        row.update(failed_attempts=F('failed_attempts') + 1)
        row.filter(failed_attempts__gte=self.MAX_ATTEMPTS).update(
            failed_attempts=0, locked_until=timezone.now() + self.LOCKOUT)
        return False


class Group(PinProtected):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    public_id = models.CharField(max_length=100, unique=True, blank=True)  # Shareable, editable ID
    name = models.CharField(max_length=100)
    postcode = models.CharField(max_length=20, blank=True, default='')
    # The group rule: this method, with each member's split_value.
    split_method = models.CharField(max_length=10, choices=SplitMethod.choices, default=SplitMethod.EQUAL)
    created_at = models.DateTimeField(auto_now_add=True)

    @property
    def starting_split_value(self):
        """Join the people sharing the rest. If the percentages already add up to 100 there
        is no rest, so a newcomer has none until an admin decides."""
        if self.split_method != SplitMethod.PERCENT:
            return 1
        return None if self.members.filter(split_value=None).exists() else 0

    def save(self, *args, **kwargs):
        if not self.public_id:
            self.public_id = generate_public_id()
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class Member(PinProtected):
    """A blank PIN means the member was added by someone else (or had their PIN reset)
    and will choose one the first time they log in, using the group PIN."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    group = models.ForeignKey(Group, related_name='members', on_delete=models.CASCADE)
    name = models.CharField(max_length=100)
    is_admin = models.BooleanField(default=False)
    # Null means an equal share of what is left after everyone with a set percentage.
    split_value = models.DecimalField(max_digits=10, decimal_places=2, default=1, null=True, blank=True)
    joined_at = models.DateTimeField(auto_now_add=True)
    # First and last day living there. Null means no limit.
    moved_in = models.DateField(null=True, blank=True)
    moved_out = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ['joined_at', 'id']

    # Lets DRF treat a member as request.user.
    is_authenticated = True
    is_anonymous = False

    def was_there(self, date):
        return (not self.moved_in or self.moved_in <= date) and (not self.moved_out or date <= self.moved_out)

    def days_there(self, start, end):
        first = max(start, self.moved_in or start)
        last = min(end, self.moved_out or end)
        return max(0, (last - first).days + 1)

    def __str__(self):
        return f"{self.name} ({self.group.name})"


class MemberSession(models.Model):
    """A login. Only the hash is stored, so a leaked database holds no usable tokens."""
    LIFETIME = timedelta(days=90)

    member = models.ForeignKey(Member, related_name='sessions', on_delete=models.CASCADE)
    token_hash = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()

    @staticmethod
    def hash_token(token):
        return hashlib.sha256(token.encode()).hexdigest()

    @classmethod
    def start(cls, member):
        member.sessions.filter(expires_at__lte=timezone.now()).delete()
        token = secrets.token_urlsafe(32)
        cls.objects.create(member=member, token_hash=cls.hash_token(token),
                           expires_at=timezone.now() + cls.LIFETIME)
        return token


class Payment(models.Model):
    """Money one member says they gave another. See payments.py for what confirming does."""
    class Status(models.TextChoices):
        WAITING = 'waiting'
        CONFIRMED = 'confirmed'
        REJECTED = 'rejected'

    class Method(models.TextChoices):
        BANK = 'bank'
        CASH = 'cash'
        CARD = 'card'
        OTHER = 'other'
        OFFSET = 'offset'  # opposite debts cancelled out; no money moved, so the amount is 0

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    group = models.ForeignKey(Group, related_name='payments', on_delete=models.CASCADE)
    payer = models.ForeignKey(Member, related_name='payments_made', on_delete=models.CASCADE)
    receiver = models.ForeignKey(Member, related_name='payments_received', on_delete=models.CASCADE)
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.WAITING)
    method = models.CharField(max_length=10, choices=Method.choices, default=Method.BANK)
    note = models.CharField(max_length=255, blank=True, default='')
    paid_on = models.DateField(default=timezone.localdate)
    image = models.ImageField(upload_to=payment_image_path, null=True, blank=True)
    reason = models.CharField(max_length=255, blank=True, default='')  # why it was rejected
    created_by = models.ForeignKey(Member, related_name='+', null=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)
    decided_by = models.ForeignKey(Member, related_name='+', null=True, blank=True, on_delete=models.SET_NULL)
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.amount} from {self.payer.name} to {self.receiver.name}'

    def can_be_confirmed_by(self, member):
        """The receiver or an admin, but an admin cannot vouch for their own payment
        unless the receiver has not joined and so cannot answer."""
        if member.pk == self.receiver_id:
            return True
        return member.is_admin and (member.pk != self.payer_id or not self.receiver.has_pin)

    def can_be_undone_by(self, member):
        if self.method == self.Method.OFFSET and member.pk == self.payer_id:
            return True
        return member.is_admin or member.pk == self.receiver_id


class Category(models.Model):
    DEFAULTS = ['Rent', 'Food', 'Bills', 'Travel', 'Home', 'Fun', 'Other']

    group = models.ForeignKey(Group, related_name='categories', on_delete=models.CASCADE)
    name = models.CharField(max_length=30)

    class Meta:
        ordering = ['id']

    def __str__(self):
        return self.name


class Budget(models.Model):
    """A monthly limit. No member means the whole group's; no category means all spending."""
    group = models.ForeignKey(Group, related_name='budgets', on_delete=models.CASCADE)
    member = models.ForeignKey(Member, related_name='budgets', null=True, on_delete=models.CASCADE)
    category = models.ForeignKey(Category, related_name='budgets', null=True, on_delete=models.CASCADE)
    amount = models.DecimalField(max_digits=10, decimal_places=2)

    class Meta:
        ordering = ['id']


class ReceiptQuerySet(models.QuerySet):
    def for_display(self):
        """Everything ReceiptSerializer needs, without a query per receipt."""
        return self.annotate(comment_total=Count('comments')).prefetch_related('splits')


class Receipt(models.Model):
    objects = ReceiptQuerySet.as_manager()

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    group = models.ForeignKey(Group, related_name='receipts', on_delete=models.CASCADE)
    payer = models.ForeignKey(Member, related_name='paid_receipts', on_delete=models.CASCADE)
    total = models.DecimalField(max_digits=10, decimal_places=2)
    description = models.CharField(max_length=255, blank=True, default='')
    image = models.ImageField(upload_to=receipt_image_path, null=True, blank=True)
    date = models.DateField(default=timezone.localdate)
    # A repayment between two members, not spending.
    is_settlement = models.BooleanField(default=False)
    payment = models.ForeignKey(Payment, related_name='entries', null=True, blank=True,
                                on_delete=models.CASCADE)
    # Money back on an earlier bill. `total` stays positive; the ledger counts it in reverse,
    # and `payer` is whoever received the money.
    refund_of = models.ForeignKey('self', related_name='refunds', null=True, blank=True,
                                  on_delete=models.CASCADE)
    category = models.ForeignKey(Category, related_name='receipts', null=True, blank=True,
                                 on_delete=models.SET_NULL)
    # Set when the bill is shared by days; each split then says how many days that person was there.
    period_start = models.DateField(null=True, blank=True)
    period_end = models.DateField(null=True, blank=True)
    # Null once the member who added it has been removed.
    created_by = models.ForeignKey(Member, related_name='added_receipts', null=True, blank=True,
                                   on_delete=models.SET_NULL)
    split_method = models.CharField(max_length=10, choices=SplitMethod.choices, default=SplitMethod.EQUAL)
    # Custom splits are left alone when the group rule changes.
    is_custom_split = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.total} by {self.payer.name}"


class ReceiptSplit(models.Model):
    receipt = models.ForeignKey(Receipt, related_name='splits', on_delete=models.CASCADE)
    member = models.ForeignKey(Member, related_name='receipt_splits', on_delete=models.CASCADE)
    # Shares, a percentage or pounds, depending on the receipt's split_method.
    weight = models.FloatField(default=1.0)
    # Pays an equal share of what is left, instead of a set percentage or amount.
    is_rest = models.BooleanField(default=False)
    # Days there during the receipt's period. Null when the bill is not shared by days.
    days = models.PositiveIntegerField(null=True, blank=True)


class Comment(models.Model):
    receipt = models.ForeignKey(Receipt, related_name='comments', on_delete=models.CASCADE)
    author = models.ForeignKey(Member, related_name='comments', null=True, on_delete=models.SET_NULL)
    author_name = models.CharField(max_length=100)
    text = models.CharField(max_length=1000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['id']


class Activity(models.Model):
    """Who did what. Written by activity.log and never changed."""
    group = models.ForeignKey(Group, related_name='activity', on_delete=models.CASCADE)
    member = models.ForeignKey(Member, related_name='+', null=True, on_delete=models.SET_NULL)
    member_name = models.CharField(max_length=100)
    text = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-id']
        verbose_name_plural = 'activity'


class PayDetails(models.Model):
    """Where to send a member money. Only shown to people who owe them."""
    member = models.OneToOneField(Member, related_name='pay_details', on_delete=models.CASCADE)
    account_name = models.CharField(max_length=100, blank=True, default='')
    sort_code = models.CharField(max_length=6, blank=True, default='')
    account_number = models.CharField(max_length=8, blank=True, default='')
    link = models.URLField(max_length=300, blank=True, default='')
    updated_at = models.DateTimeField(auto_now=True)


class Invite(models.Model):
    """A link that lets people join without the group PIN. One per group, stored hashed."""
    LIFETIME = timedelta(days=7)

    group = models.OneToOneField(Group, related_name='invite', on_delete=models.CASCADE)
    token_hash = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()

    @property
    def has_expired(self):
        return self.expires_at <= timezone.now()

    @classmethod
    def start(cls, group):
        token = secrets.token_urlsafe(24)
        invite, _ = cls.objects.update_or_create(group=group, defaults={
            'token_hash': MemberSession.hash_token(token), 'expires_at': timezone.now() + cls.LIFETIME})
        return token, invite

    @classmethod
    def find(cls, token):
        return cls.objects.select_related('group').filter(
            token_hash=MemberSession.hash_token(str(token)), expires_at__gt=timezone.now()).first()


class PushSubscription(models.Model):
    """One phone or browser. Tied to a login, so logging out or a PIN reset stops notifications."""
    session = models.OneToOneField(MemberSession, related_name='push', on_delete=models.CASCADE)
    endpoint = models.CharField(max_length=1000, unique=True)
    p256dh = models.CharField(max_length=200)
    auth = models.CharField(max_length=100)
    bills = models.BooleanField(default=True)
    confirm = models.BooleanField(default=True)
    results = models.BooleanField(default=True)
    comments = models.BooleanField(default=True)
