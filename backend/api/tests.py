import io
import json
import random
import shutil
import tempfile
import uuid
from datetime import timedelta
from decimal import Decimal
from importlib import import_module

from django.apps import apps
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db.models import F
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from PIL import Image
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient, APITestCase

from .ledger import split_pennies, suggest_payments
from .models import Group, Member, MemberSession, Payment, Receipt
from .splits import clean_split, resolve_split

MEDIA = tempfile.mkdtemp()


def png():
    buffer = io.BytesIO()
    Image.new('RGB', (2, 2)).save(buffer, 'PNG')
    return SimpleUploadedFile('receipt.png', buffer.getvalue(), 'image/png')


class LedgerTests(SimpleTestCase):
    def test_shares_always_add_up(self):
        for total in (1, 100, 1000, 1001, 9999):
            for people in range(1, 8):
                self.assertEqual(sum(split_pennies(total, {i: 1.0 for i in range(people)}).values()), total)

    def test_weights(self):
        self.assertEqual(split_pennies(900, {'a': 2.0, 'b': 1.0}), {'a': 600, 'b': 300})

    def test_payments_match_worked_example(self):
        self.assertEqual(suggest_payments({'A': 3400, 'B': -2600, 'C': -200, 'D': -600}),
                         [('B', 'A', 2600), ('C', 'A', 200), ('D', 'A', 600)])

    def test_part_payment_leaves_every_other_debt_alone(self):
        for seed in range(2000):
            rng = random.Random(seed)
            values = [rng.randint(-5000, 5000) for _ in range(rng.randint(2, 6))]
            nets = dict(enumerate([*values, -sum(values)]))
            debts = {(a, b): n for a, b, n in suggest_payments(nets)}
            if not debts:
                continue
            (debtor, creditor), owed = rng.choice(list(debts.items()))
            paid = rng.randint(1, owed)
            nets[debtor] += paid
            nets[creditor] -= paid
            debts[debtor, creditor] -= paid
            self.assertEqual({(a, b): n for a, b, n in suggest_payments(nets)},
                             {pair: n for pair, n in debts.items() if n})

    def test_payments_clear_every_balance(self):
        nets = {'a': 667, 'b': -333, 'c': -334, 'd': 50, 'e': -50}
        for debtor, creditor, amount in suggest_payments(nets):
            nets[debtor] += amount
            nets[creditor] -= amount
        self.assertEqual(set(nets.values()), {0})


@override_settings(MEDIA_ROOT=MEDIA, PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])
class ApiTestCase(APITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA, ignore_errors=True)

    def setUp(self):
        cache.clear()
        self.anon = APIClient()
        self.ann, data = self.create_group()
        self.group_id = data['group']['id']
        self.ann_id = str(data['member_id'])
        self.bob, self.bob_id = self.register('Bob', '2222')
        self.cat, self.cat_id = self.register('Cat', '3333')

    def client_for(self, token):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f'Token {token}')
        return client

    def create_group(self, **extra):
        response = self.anon.post('/api/groups/create/', {
            'name': 'Flat', 'postcode': 'zz1  1zz', 'pin': '9999',
            'creator_name': 'Ann', 'creator_pin': '1111', **extra}, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        return self.client_for(response.data['token']), response.data

    def join(self, **data):
        return self.anon.post('/api/groups/join/', {'group_id': self.group_id, **data}, format='json')

    def register(self, name, pin):
        response = self.join(name=name, pin=pin, group_pin='9999')
        self.assertEqual(response.status_code, 200, response.data)
        return self.client_for(response.data['token']), str(response.data['member_id'])

    def add_expense(self, client=None, payer=None, total='10.00', split=None, **extra):
        """Exactly what the web app sends: a multipart form with the split as JSON."""
        split_data = {'method': 'equal', 'values': {str(m): 1 for m in split}} if split else {'method': 'group'}
        return (client or self.ann).post('/api/receipts/', {
            'payer': payer or self.ann_id, 'total': total, 'description': 'Food',
            'date': '2026-05-10',
            'split_data': json.dumps(split_data), **extra})

    def get(self, path, client=None, **params):
        response = (client or self.ann).get(f'/api/groups/{self.group_id}/{path}', params)
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def pay(self, client=None, payer=None, receiver=None, amount='1.00', **extra):
        return (client or self.ann).post('/api/payments/', {
            'payer': payer or self.bob_id, 'receiver': receiver or self.ann_id,
            'amount': amount, 'method': 'bank', 'paid_on': timezone.localdate().isoformat(), **extra})

    def act(self, payment, action, client=None, **data):
        return (client or self.ann).post(f"/api/payments/{payment['id']}/{action}/", data)

    def debts(self):
        """{(from, to): pounds left}"""
        return {(str(d['from']), str(d['to'])): d['left'] for d in self.get('debts/')}

    def settle(self):
        """Pay one whole debt."""
        (payer, receiver), left = next(iter(self.debts().items()))
        response = self.pay(payer=payer, receiver=receiver, amount=left)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['status'], 'confirmed')

    def settle_all(self):
        while self.debts():
            self.settle()


class AuthTests(ApiTestCase):
    def test_lookup_finds_group_without_leaking(self):
        for query in ('ZZ11ZZ', 'zz1 1zz', self.get('')['public_id'].lower()):
            response = self.anon.get('/api/groups/lookup/', {'q': query})
            self.assertEqual(len(response.data), 1, query)
            self.assertEqual(set(response.data[0]), {'id', 'name', 'members'})
            self.assertEqual(set(response.data[0]['members'][0]), {'id', 'name', 'has_pin'})

    def test_lookup_does_not_match_blank_postcodes(self):
        Group.objects.create(name='Old group')
        self.assertEqual(self.anon.get('/api/groups/lookup/', {'q': 'nothing'}).data, [])
        self.assertEqual(self.anon.get('/api/groups/lookup/', {'q': ' '}).status_code, 400)

    def test_everything_else_needs_a_login(self):
        receipt = self.add_expense().data['id']
        for method, path in (
            ('get', f'groups/{self.group_id}/'), ('patch', f'groups/{self.group_id}/'),
            ('get', f'groups/{self.group_id}/balances/'), ('get', f'groups/{self.group_id}/history/'),
            ('post', f'groups/{self.group_id}/debts/'), ('post', 'payments/'), ('post', 'members/'),
            ('delete', f'members/{self.bob_id}/'), ('post', 'receipts/'),
            ('delete', f'receipts/{receipt}/'),
        ):
            self.assertEqual(getattr(self.anon, method)(f'/api/{path}').status_code, 401, path)

    def test_no_endpoint_lists_all_groups(self):
        self.assertEqual(self.ann.get('/api/groups/').status_code, 404)

    def test_pins_are_hashed_and_never_returned(self):
        self.assertNotIn('9999', Group.objects.get().pin)
        self.assertNotIn('pin', self.get(''))

    def test_login(self):
        self.assertEqual(self.join(member_id=self.bob_id, pin='2222').status_code, 200)
        self.assertEqual(self.join(member_id=self.bob_id, pin='0000').status_code, 400)

    def test_login_warns_when_pin_is_the_group_pin(self):
        self.assertFalse(self.join(member_id=self.ann_id, pin='1111').data['pin_is_group_pin'])
        group = Group.objects.get()
        group.set_pin('1111')
        group.save()
        self.assertTrue(self.join(member_id=self.ann_id, pin='1111').data['pin_is_group_pin'])

    def test_lockout_after_five_wrong_pins(self):
        for _ in range(5):
            self.assertEqual(self.join(member_id=self.bob_id, pin='0000').status_code, 400)
        self.assertEqual(self.join(member_id=self.bob_id, pin='2222').status_code, 429)
        Member.objects.filter(pk=self.bob_id).update(locked_until=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.join(member_id=self.bob_id, pin='2222').status_code, 200)

    def test_registering_needs_group_pin_and_free_name(self):
        self.assertEqual(self.join(name='Dan', pin='4444').status_code, 400)
        self.assertEqual(self.join(name='bob', pin='4444', group_pin='9999').status_code, 400)
        self.assertEqual(self.join(name='Dan', pin='9999', group_pin='9999').status_code, 400)
        self.assertEqual(self.join(name=' ', pin='4444', group_pin='9999').status_code, 400)

    def test_added_member_claims_account_with_group_pin(self):
        dan = self.bob.post('/api/members/', {'name': 'Dan'}).data
        self.assertFalse(dan['has_pin'])
        self.assertEqual(self.join(member_id=dan['id'], pin='0000').status_code, 400)
        self.assertEqual(self.join(member_id=dan['id'], pin='4444', group_pin='9999').status_code, 200)
        self.assertEqual(self.join(member_id=dan['id'], pin='4444').status_code, 200)

    def test_creator_pin_must_differ_from_group_pin(self):
        response = self.anon.post('/api/groups/create/', {
            'name': 'X', 'postcode': 'A1', 'pin': '1234', 'creator_name': 'A', 'creator_pin': '1234'})
        self.assertEqual(response.status_code, 400)
        self.assertIn('different', response.data['error'])

    def test_logout_and_expiry(self):
        self.assertEqual(self.bob.post('/api/groups/logout/').status_code, 204)
        self.assertEqual(self.bob.get(f'/api/groups/{self.group_id}/').status_code, 401)
        MemberSession.objects.update(expires_at=timezone.now())
        self.assertEqual(self.ann.get(f'/api/groups/{self.group_id}/').status_code, 401)

    def test_bad_ids_are_not_server_errors(self):
        self.group_id = 'nope'
        self.assertEqual(self.join(pin='1').status_code, 404)
        self.group_id = str(uuid.uuid4())
        self.assertEqual(self.join(pin='1').status_code, 404)


class ExpenseTests(ApiTestCase):
    def test_add_expense_updates_balances(self):
        response = self.add_expense(image=png())
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(len(response.data['splits']), 3)
        self.assertNotIn('receipt.png', response.data['image'])
        balances = self.get('balances/')
        self.assertAlmostEqual(sum(balances.values()), 0)
        self.assertIn(balances[self.ann_id], (6.66, 6.67))

    def test_date_defaults_to_today(self):
        response = self.ann.post('/api/receipts/', {
            'payer': self.ann_id, 'total': '5', 'split_data': json.dumps({'method': 'group'})})
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['date'], timezone.localdate().isoformat())

    def test_invalid_expenses_are_rejected(self):
        for bad in ({'total': '0'}, {'total': '-5'}, {'split_data': '[]'}, {'split_data': 'x'},
                    {'date': (timezone.localdate() + timedelta(days=5)).isoformat()},
                    {'split': [str(uuid.uuid4())]},
                    {'split_data': json.dumps({'method': 'shares', 'values': {self.bob_id: -1}})}):
            response = self.add_expense(**bad)
            self.assertEqual(response.status_code, 400, bad)
            self.assertIsInstance(response.data['error'], str)
        self.assertEqual(Receipt.objects.count(), 0)

    def test_edit_changes_payer_split_and_image(self):
        receipt = self.add_expense(image=png()).data
        url = f"/api/receipts/{receipt['id']}/"
        storage = Receipt.objects.get().image.storage
        old_image = Receipt.objects.get().image.name
        response = self.ann.patch(url, {
            'payer': self.bob_id, 'total': '8', 'image': '',
            'split_data': json.dumps({'method': 'equal', 'values': {self.ann_id: 1, self.bob_id: 1}})})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNone(response.data['image'])
        self.assertFalse(storage.exists(old_image))
        self.assertEqual(self.get('balances/'),
                         {self.ann_id: -4, self.bob_id: 4, self.cat_id: 0})

    def test_edit_without_image_keeps_it(self):
        receipt = self.add_expense(image=png()).data
        response = self.ann.patch(f"/api/receipts/{receipt['id']}/", {'total': '12'})
        self.assertEqual(response.data['image'], receipt['image'])

    def test_only_adder_or_admin_can_change(self):
        # Bob adds a bill that Cat paid.
        url = f"/api/receipts/{self.add_expense(self.bob, self.cat_id).data['id']}/"
        self.assertEqual(self.cat.patch(url, {'total': '1'}).status_code, 403)
        self.assertEqual(self.cat.delete(url).status_code, 403)
        self.assertEqual(self.bob.patch(url, {'total': '1'}).status_code, 200)
        self.assertEqual(self.ann.delete(url).status_code, 204)

    def test_other_groups_are_invisible(self):
        receipt = self.add_expense().data['id']
        stranger, data = self.create_group(name='Other')
        self.assertEqual(stranger.get(f'/api/groups/{self.group_id}/').status_code, 404)
        self.assertEqual(stranger.delete(f'/api/receipts/{receipt}/').status_code, 404)
        self.assertEqual(stranger.delete(f'/api/members/{self.bob_id}/').status_code, 404)
        self.assertEqual(self.add_expense(payer=data['member_id']).status_code, 400)
        self.assertEqual(self.add_expense(split=[data['member_id']]).status_code, 400)

    def test_history(self):
        self.add_expense(total='5')
        self.add_expense(self.bob, self.bob_id, total='50')
        self.assertEqual([r['total'] for r in self.get('history/', sort='amount')], ['5.00', '50.00'])
        self.assertEqual(len(self.get('history/', search='bob')), 1)
        self.assertEqual(self.get('history/', month=4, year=2026), [])
        for params in ({'month': 'x', 'year': 'y'}, {'month': 5}, {'month': 13, 'year': 2026}):
            response = self.ann.get(f'/api/groups/{self.group_id}/history/', params)
            self.assertEqual(response.status_code, 400, params)


class PaymentTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.add_expense(total='60', split=[self.ann_id, self.bob_id])  # Bob owes Ann 30 for May

    def test_receiver_records_and_it_counts_at_once(self):
        payment = self.pay(amount='10').data
        self.assertEqual(payment['status'], 'confirmed')
        self.assertEqual(self.debts(), {(self.bob_id, self.ann_id): 20})
        debt = self.get('debts/')[0]
        self.assertEqual((debt['paid'], debt['waiting']), (10, 0))

    def test_payer_records_and_it_waits(self):
        payment = self.pay(self.bob, amount='10', image=png(), note='half').data
        self.assertEqual((payment['status'], payment['note']), ('waiting', 'half'))
        self.assertNotIn('receipt.png', payment['image'])
        self.assertEqual(self.debts(), {(self.bob_id, self.ann_id): 30})
        self.assertEqual(self.get('debts/')[0]['waiting'], 10)
        self.assertEqual(self.get('balances/')[self.bob_id], -30)

        self.assertEqual(self.act(payment, 'confirm', self.bob).status_code, 403)
        self.assertEqual(self.act(payment, 'confirm', self.cat).status_code, 403)
        self.assertEqual(self.act(payment, 'confirm').data['status'], 'confirmed')
        self.assertEqual(self.get('balances/')[self.bob_id], -20)
        self.assertEqual(self.act(payment, 'confirm').status_code, 409)
        self.assertEqual(self.get('balances/')[self.bob_id], -20)

    def test_who_may_record(self):
        self.assertEqual(self.pay(self.cat).status_code, 403)
        # Cat paid a bill for Bob; Ann is the admin.
        self.add_expense(payer=self.cat_id, total='8', split=[self.bob_id], date='2026-06-01')
        by_admin = self.pay(receiver=self.cat_id, amount='3').data
        self.assertEqual(by_admin['status'], 'confirmed')

    def test_admin_cannot_confirm_their_own_payment(self):
        self.add_expense(payer=self.bob_id, total='80', split=[self.ann_id], date='2026-06-01')
        payment = self.pay(payer=self.ann_id, receiver=self.bob_id, amount='8').data
        self.assertEqual((payment['status'], payment['can_confirm']), ('waiting', False))
        self.assertEqual(self.act(payment, 'confirm').status_code, 403)
        self.assertEqual(self.act(payment, 'confirm', self.bob).status_code, 200)

    def test_admin_can_confirm_if_the_receiver_has_not_joined(self):
        dan = str(self.ann.post('/api/members/', {'name': 'Dan'}).data['id'])
        self.add_expense(payer=dan, total='8', split=[self.ann_id], date='2026-06-01')
        payment = self.pay(payer=self.ann_id, receiver=dan, amount='8').data
        self.assertEqual(payment['status'], 'waiting')
        self.assertEqual(self.act(payment, 'confirm').status_code, 200)

    def test_cannot_pay_too_much(self):
        self.assertEqual(self.pay(amount='30.01').status_code, 409)
        self.assertEqual(self.pay(amount='0').status_code, 400)
        self.assertEqual(self.pay(payer=self.cat_id).status_code, 409)
        self.assertEqual(self.pay(self.bob, amount='20').status_code, 201)
        self.assertEqual(self.pay(self.bob, amount='20').status_code, 409)
        self.assertEqual(self.pay(self.bob, amount='10').status_code, 201)

    def test_invalid_details(self):
        future = (timezone.localdate() + timedelta(days=5)).isoformat()
        for bad in ({'paid_on': future}, {'method': 'magic'}, {'receiver': self.bob_id}):
            self.assertEqual(self.pay(**bad).status_code, 400, bad)

    def test_oldest_month_is_paid_first(self):
        self.add_expense(total='80', split=[self.ann_id, self.bob_id], date='2026-06-05')
        self.assertEqual([m['amount'] for m in self.get('debts/')[0]['months']], [30, 40])
        self.pay(amount='50')
        self.assertEqual(self.get('balances/', month=5, year=2026)[self.bob_id], 0)
        self.assertEqual(self.get('debts/')[0]['months'], [{'month': 6, 'year': 2026, 'amount': 20}])
        entries = Receipt.objects.filter(is_settlement=True).order_by('date')
        self.assertEqual([(e.date.isoformat(), e.total) for e in entries],
                         [('2026-05-31', 30), ('2026-06-30', 20)])
        months = {m['month']: m['settled'] for m in self.get('available_months/')}
        self.assertEqual(months, {5: True, 6: False})

    def test_reject(self):
        payment = self.pay(self.bob, amount='10').data
        self.assertEqual(self.act(payment, 'reject', self.bob).status_code, 403)
        rejected = self.act(payment, 'reject', reason='Nothing arrived').data
        self.assertEqual((rejected['status'], rejected['reason']), ('rejected', 'Nothing arrived'))
        debt = self.get('debts/')[0]
        self.assertEqual((debt['left'], debt['waiting']), (30, 0))
        self.assertEqual(self.act(payment, 'confirm').status_code, 409)

    def test_undo(self):
        payment = self.pay(amount='10').data
        self.assertEqual(self.act(payment, 'undo', self.bob).status_code, 403)
        self.assertEqual(self.act(payment, 'undo').data['status'], 'waiting')
        self.assertEqual(self.debts(), {(self.bob_id, self.ann_id): 30})
        self.assertFalse(Receipt.objects.filter(is_settlement=True).exists())
        self.assertEqual(self.act(payment, 'undo').status_code, 409)

    def test_cancel_a_waiting_payment(self):
        payment = self.pay(self.bob, amount='10', image=png()).data
        url = f"/api/payments/{payment['id']}/"
        stored = Payment.objects.get().image
        self.assertEqual(self.cat.delete(url).status_code, 403)
        self.assertEqual(self.bob.delete(url).status_code, 204)
        self.assertFalse(stored.storage.exists(stored.name))
        confirmed = self.pay(amount='10').data
        self.assertEqual(self.ann.delete(f"/api/payments/{confirmed['id']}/").status_code, 409)

    def test_confirm_is_refused_if_less_is_owed_now(self):
        payment = self.pay(self.bob, amount='30').data
        bill = Receipt.objects.get(is_settlement=False)
        self.ann.patch(f'/api/receipts/{bill.pk}/', {'total': '40'})
        response = self.act(payment, 'confirm')
        self.assertEqual(response.status_code, 409)
        self.assertIn('20.00', response.data['error'])

    def test_settlement_entries_cannot_be_changed_directly(self):
        self.pay(amount='10')
        url = f'/api/receipts/{Receipt.objects.get(is_settlement=True).pk}/'
        self.assertEqual(self.ann.delete(url).status_code, 400)
        self.assertEqual(self.ann.patch(url, {'total': '1'}).status_code, 400)

    def test_other_groups_cannot_touch_payments(self):
        payment = self.pay(self.bob, amount='10').data
        stranger, data = self.create_group(name='Other')
        self.assertEqual(stranger.get('/api/payments/').data, [])
        self.assertEqual(self.act(payment, 'confirm', stranger).status_code, 404)
        self.assertEqual(stranger.delete(f"/api/payments/{payment['id']}/").status_code, 404)
        self.assertEqual(self.pay(receiver=data['member_id']).status_code, 400)
        self.assertEqual(self.anon.get('/api/payments/').status_code, 401)
        self.assertEqual(len(self.ann.get('/api/payments/').data), 1)

    def test_member_with_a_waiting_payment_cannot_be_removed(self):
        payment = self.pay(self.bob, amount='10').data
        Receipt.objects.all().delete()
        self.assertEqual(self.ann.delete(f'/api/members/{self.bob_id}/').status_code, 409)
        self.act(payment, 'reject')
        self.assertEqual(self.ann.delete(f'/api/members/{self.bob_id}/').status_code, 204)


class GroupAdminTests(ApiTestCase):
    def patch_group(self, client, **data):
        return client.patch(f'/api/groups/{self.group_id}/', data, format='json')

    def test_only_admin_edits_group(self):
        self.assertEqual(self.patch_group(self.bob, name='X').status_code, 403)
        response = self.patch_group(self.ann, name='New', postcode=' ab1  2cd ', public_id='our-flat')
        self.assertEqual((response.data['name'], response.data['postcode'], response.data['public_id']),
                         ('New', 'AB1 2CD', 'our-flat'))
        self.assertEqual(self.patch_group(self.ann, public_id='a/b').status_code, 400)

    def test_public_id_must_be_unique(self):
        self.create_group()
        other = Group.objects.exclude(pk=self.group_id).get()
        self.assertEqual(self.patch_group(self.ann, public_id=other.public_id).status_code, 400)

    def test_change_group_pin(self):
        self.assertEqual(self.patch_group(self.ann, pin='1111').status_code, 400)
        self.assertEqual(self.patch_group(self.ann, pin='8888').status_code, 200)
        self.assertEqual(self.join(name='Dan', pin='4444', group_pin='9999').status_code, 400)
        self.assertEqual(self.join(name='Dan', pin='4444', group_pin='8888').status_code, 200)

    def test_member_cannot_make_themself_admin(self):
        response = self.bob.post('/api/members/', {'name': 'Dan', 'is_admin': True})
        self.assertFalse(response.data['is_admin'])
        self.assertEqual(self.bob.post(f'/api/members/{self.bob_id}/set_admin/', {'is_admin': True}).status_code, 403)
        self.assertEqual(self.ann.post(f'/api/members/{self.bob_id}/set_admin/', {'is_admin': True}).status_code, 200)
        self.assertTrue(Member.objects.get(pk=self.bob_id).is_admin)

    def test_remove_member(self):
        self.add_expense(split=[self.ann_id, self.bob_id])
        self.assertEqual(self.bob.delete(f'/api/members/{self.cat_id}/').status_code, 403)
        self.assertEqual(self.ann.delete(f'/api/members/{self.ann_id}/').status_code, 403)
        self.assertEqual(self.ann.delete(f'/api/members/{self.bob_id}/').status_code, 409)
        self.assertEqual(self.ann.delete(f'/api/members/{self.cat_id}/').status_code, 204)

    def test_reset_pin_logs_member_out(self):
        self.assertEqual(self.ann.post(f'/api/members/{self.bob_id}/reset_pin/').status_code, 200)
        self.assertEqual(self.bob.get(f'/api/groups/{self.group_id}/').status_code, 401)
        self.assertEqual(self.join(member_id=self.bob_id, pin='5555', group_pin='9999').status_code, 200)

    def test_change_own_pin(self):
        def change(current, new):
            return self.bob.post('/api/members/change_pin/', {'current_pin': current, 'new_pin': new}).status_code
        self.assertEqual(change('0000', '5555'), 400)
        self.assertEqual(change('2222', '55'), 400)
        self.assertEqual(change('2222', '9999'), 400)
        self.assertEqual(change('2222', '5555'), 204)
        self.assertEqual(self.join(member_id=self.bob_id, pin='5555').status_code, 200)


class CleanSplitTests(SimpleTestCase):
    def clean(self, method, values, total=None):
        return clean_split(method, values, {'a', 'b', 'c'}, total)

    def test_accepts_every_method(self):
        self.assertEqual(self.clean('equal', {'a': 1, 'b': 1, 'c': 0}), {'a': 1, 'b': 1})
        self.assertEqual(self.clean('shares', {'a': 2, 'b': '1.5'}), {'a': 2, 'b': Decimal('1.5')})
        self.assertEqual(self.clean('percent', {'a': '33.33', 'b': '33.33', 'c': '33.34'}),
                         {'a': Decimal('33.33'), 'b': Decimal('33.33'), 'c': Decimal('33.34')})
        self.assertEqual(self.clean('percent', {'a': 100, 'b': 0}), {'a': 100})
        self.assertEqual(self.clean('exact', {'a': '3.33', 'b': '6.67'}, Decimal('10')),
                         {'a': Decimal('3.33'), 'b': Decimal('6.67')})

    def test_exact_amounts_are_kept_to_the_penny(self):
        weights = self.clean('exact', {'a': '3.33', 'b': '6.66', 'c': '0.01'}, Decimal('10'))
        self.assertEqual(split_pennies(1000, {m: float(w) for m, w in weights.items()}),
                         {'a': 333, 'b': 666, 'c': 1})

    def test_rest_shares_what_is_left(self):
        raw = self.clean('percent', {'a': 10, 'b': None, 'c': None})
        self.assertEqual(raw, {'a': 10, 'b': None, 'c': None})
        self.assertEqual(resolve_split('percent', raw), {'a': 10, 'b': 45, 'c': 45})
        raw = self.clean('exact', {'a': '4', 'b': None, 'c': None}, Decimal('10'))
        self.assertEqual(resolve_split('exact', raw, Decimal('10')), {'a': 4, 'b': 3, 'c': 3})
        # Nothing left, so the others pay nothing.
        raw = self.clean('percent', {'a': 100, 'b': None})
        self.assertEqual(resolve_split('percent', raw), {'a': 100})

    def test_rest_is_exact_to_the_penny(self):
        raw = {'a': Decimal(10), **{f'm{i}': None for i in range(7)}}
        for total in (100, 999, 1000, 12345, 5):
            weights = {m: float(w) for m, w in resolve_split('percent', raw).items()}
            shares = split_pennies(total, weights)
            self.assertEqual(sum(shares.values()), total)
            self.assertLessEqual(abs(shares['a'] - total / 10), 1)
            rest = [v for m, v in shares.items() if m != 'a']
            self.assertLessEqual(max(rest) - min(rest), 1)
        self.assertEqual(split_pennies(1000, weights)['a'], 100)

    def test_rejects_bad_splits(self):
        for method, values, total in (
            ('percent', {'a': 50, 'b': 49}, None), ('percent', {'a': 60, 'b': 60}, None),
            ('exact', {'a': 9}, Decimal('10')), ('exact', {'a': 10}, None),
            ('shares', {'a': 0}, None), ('shares', {'a': -1, 'b': 2}, None), ('shares', {}, None),
            ('shares', {'z': 1}, None), ('shares', {'a': 'x'}, None), ('shares', {'a': 'NaN'}, None),
            ('shares', {'a': '1.001'}, None), ('shares', {'a': None}, None),
            ('percent', {'a': 110, 'b': None}, None), ('exact', {'a': 11, 'b': None}, Decimal('10')),
            ('nope', {'a': 1}, None), (None, {'a': 1}, None), ([], {'a': 1}, None), ('shares', [1], None),
        ):
            with self.assertRaises(ValidationError, msg=(method, values)):
                self.clean(method, values, total)


class SplitRuleTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        # Everybody joined long before the bills in these tests.
        Member.objects.update(joined_at=F('joined_at') - timedelta(days=3650))

    def set_rule(self, method, *values, client=None, preview=False):
        ids = [self.ann_id, self.bob_id, self.cat_id]
        return (client or self.ann).post(f'/api/groups/{self.group_id}/split_rule/', {
            'method': method, 'values': dict(zip(ids, values)), 'preview': preview}, format='json')

    def weights(self, receipt_id):
        return {str(s.member_id): s.weight for s in Receipt.objects.get(pk=receipt_id).splits.all()}

    def test_new_bills_follow_the_rule(self):
        self.assertEqual(self.set_rule('percent', 50, 30, 20).status_code, 200)
        bill = self.add_expense(total='60').data
        self.assertFalse(bill['is_custom_split'])
        self.assertEqual(bill['split_method'], 'percent')
        self.assertEqual(self.get('balances/'), {self.ann_id: 30, self.bob_id: -18, self.cat_id: -12})
        group = self.get('')
        self.assertEqual(group['split_method'], 'percent')
        self.assertEqual([m['split_value'] for m in group['members']], [50, 30, 20])

    def test_rule_changes_only_open_bills_without_a_custom_split(self):
        settled = self.add_expense(split=None).data['id']
        self.settle_all()
        payment = Receipt.objects.filter(is_settlement=True).first().pk
        settled_before, payment_before = self.weights(settled), self.weights(payment)
        open_bill = self.add_expense(date='2026-06-01').data['id']
        custom = self.add_expense(date='2026-06-02', split=[self.bob_id]).data
        self.assertTrue(custom['is_custom_split'])

        expected = {'changed': 1, 'custom': 1, 'settled': 1}
        self.assertEqual(self.set_rule('shares', 2, 1, 1, preview=True).data, expected)
        self.assertEqual(self.weights(open_bill), {self.ann_id: 1, self.bob_id: 1, self.cat_id: 1})
        self.assertEqual(self.get('')['split_method'], 'equal')

        self.assertEqual(self.set_rule('shares', 2, 1, 1).data, expected)
        self.assertEqual(self.weights(open_bill), {self.ann_id: 2, self.bob_id: 1, self.cat_id: 1})
        self.assertEqual(self.weights(custom['id']), {self.bob_id: 1})
        self.assertEqual(self.weights(settled), settled_before)
        self.assertEqual(self.weights(payment), payment_before)

    def test_month_with_one_payment_is_already_final(self):
        bill = self.add_expense().data['id']
        self.settle()
        self.assertEqual(self.set_rule('shares', 2, 1, 1).data['settled'], 1)
        self.assertEqual(set(self.weights(bill).values()), {1})

    def test_zero_leaves_someone_out(self):
        self.set_rule('percent', 0, 100, 0)
        self.add_expense(total='10')
        self.assertEqual(self.get('balances/'), {self.ann_id: 10, self.bob_id: -10, self.cat_id: 0})

    def test_only_admin_sets_the_rule(self):
        self.assertEqual(self.set_rule('shares', 2, 1, 1, client=self.bob).status_code, 403)
        self.assertEqual(self.set_rule('percent', 50, 30, 10).status_code, 400)
        self.assertEqual(self.set_rule('exact', 5, 3, 2).status_code, 400)
        self.assertEqual(self.get('')['split_method'], 'equal')

    def test_late_joiner_is_not_added_to_earlier_bills(self):
        old = self.add_expense().data['id']
        dan = self.ann.post('/api/members/', {'name': 'Dan'}).data
        self.assertEqual(dan['split_value'], 1)
        new = self.add_expense(date=timezone.localdate().isoformat()).data['id']
        self.ann.post(f'/api/groups/{self.group_id}/split_rule/', {'method': 'shares', 'values': {
            self.ann_id: 2, self.bob_id: 1, self.cat_id: 1, dan['id']: 3}}, format='json')
        self.assertNotIn(str(dan['id']), self.weights(old))
        self.assertEqual(self.weights(new)[str(dan['id'])], 3)

    def test_member_added_under_percentages_starts_at_zero(self):
        self.set_rule('percent', 50, 30, 20)
        self.assertEqual(self.ann.post('/api/members/', {'name': 'Dan'}).data['split_value'], 0)

    def test_member_with_a_percentage_cannot_be_removed(self):
        url = f'/api/members/{self.cat_id}/'
        self.set_rule('percent', 50, 30, 20)
        self.assertEqual(self.ann.delete(url).status_code, 409)
        self.set_rule('percent', 50, 50, 0)
        self.assertEqual(self.ann.delete(url).status_code, 204)

    def test_rest_in_the_group_rule(self):
        old = self.add_expense(date='2026-06-01', total='100').data['id']
        self.assertEqual(self.set_rule('percent', 10, None, None).data['changed'], 1)
        self.assertEqual([m['split_value'] for m in self.get('')['members']], [10, None, None])
        self.assertEqual(self.weights(old), {self.ann_id: 10, self.bob_id: 45, self.cat_id: 45})

        # A newcomer shares the rest of new bills, but not of bills from before they joined.
        dan = self.ann.post('/api/members/', {'name': 'Dan'}).data
        self.assertIsNone(dan['split_value'])
        new = self.add_expense(date=timezone.localdate().isoformat()).data
        self.assertEqual(self.weights(new['id']),
                         {self.ann_id: 10, self.bob_id: 30, self.cat_id: 30, str(dan['id']): 30})
        self.assertEqual([s['is_rest'] for s in new['splits']].count(True), 3)
        self.ann.post(f'/api/groups/{self.group_id}/split_rule/', {'method': 'percent', 'values': {
            self.ann_id: 20, self.bob_id: None, self.cat_id: None, dan['id']: None}}, format='json')
        self.assertEqual(self.weights(old), {self.ann_id: 20, self.bob_id: 40, self.cat_id: 40})

    def test_removing_people_from_a_rule_with_rest(self):
        self.set_rule('percent', 50, 10, None)
        self.assertEqual(self.ann.delete(f'/api/members/{self.cat_id}/').status_code, 409)
        self.assertEqual(self.ann.delete(f'/api/members/{self.bob_id}/').status_code, 204)

    def test_rest_of_an_exact_split_follows_the_total(self):
        split = {'method': 'exact', 'values': {self.ann_id: '4', self.bob_id: None, self.cat_id: None}}
        bill = self.add_expense(split_data=json.dumps(split)).data['id']
        self.assertEqual(self.weights(bill), {self.ann_id: 4, self.bob_id: 3, self.cat_id: 3})
        url = f'/api/receipts/{bill}/'
        self.assertEqual(self.ann.patch(url, {'total': '20'}).status_code, 200)
        self.assertEqual(self.weights(bill), {self.ann_id: 4, self.bob_id: 8, self.cat_id: 8})
        self.assertEqual(self.ann.patch(url, {'total': '3'}).status_code, 400)

    def test_last_person_in_the_rule_cannot_be_removed(self):
        self.set_rule('equal', 0, 0, 1)
        self.assertEqual(self.ann.delete(f'/api/members/{self.cat_id}/').status_code, 409)

    def test_editing_other_details_keeps_a_settled_bills_split(self):
        bill = self.add_expense().data['id']
        self.settle()
        self.set_rule('shares', 2, 1, 1)
        self.ann.patch(f'/api/receipts/{bill}/', {'description': 'Renamed'})
        self.assertEqual(set(self.weights(bill).values()), {1})

    def test_exact_split_must_match_a_changed_total(self):
        split = {'method': 'exact', 'values': {self.ann_id: '4.00', self.bob_id: '6.00'}}
        bill = self.add_expense(split_data=json.dumps(split)).data
        self.assertEqual(self.get('balances/')[self.bob_id], -6)
        url = f"/api/receipts/{bill['id']}/"
        self.assertEqual(self.ann.patch(url, {'total': '12'}).status_code, 400)
        self.assertEqual(self.ann.patch(url, {'total': '10.00', 'description': 'x'}).status_code, 200)
        split['values'][self.bob_id] = '8.00'
        self.assertEqual(self.ann.patch(url, {'total': '12', 'split_data': json.dumps(split)}).status_code, 200)

    def test_custom_bill_can_return_to_the_group_rule(self):
        bill = self.add_expense(split=[self.bob_id]).data['id']
        self.set_rule('shares', 2, 1, 1)
        data = self.ann.patch(f'/api/receipts/{bill}/', {'split_data': '{"method": "group"}'}).data
        self.assertFalse(data['is_custom_split'])
        self.assertEqual(self.weights(bill), {self.ann_id: 2, self.bob_id: 1, self.cat_id: 1})


class SplitMigrationTests(TestCase):
    def test_old_bills_are_classified(self):
        group = Group.objects.create(name='G')
        past = timezone.now() - timedelta(days=100)
        a, b, late = (Member.objects.create(group=group, name=n) for n in 'ABL')
        Member.objects.filter(pk__in=[a.pk, b.pk]).update(joined_at=past)

        def bill(weights, **extra):
            receipt = Receipt.objects.create(group=group, payer=b, total=10,
                                             date=(past + timedelta(days=5)).date(), **extra)
            for member, weight in weights.items():
                receipt.splits.create(member=member, weight=weight)
            return receipt

        everyone, uneven, subset = bill({a: 1, b: 1}), bill({a: 2, b: 1}), bill({a: 1})
        payment = bill({a: 1}, is_settlement=True)
        import_module('api.migrations.0008_classify_existing_splits').classify(apps, None)
        for receipt, custom, method in ((everyone, False, 'equal'), (uneven, True, 'shares'),
                                        (subset, True, 'equal'), (payment, False, 'equal')):
            receipt.refresh_from_db()
            self.assertEqual((receipt.is_custom_split, receipt.split_method), (custom, method))
            self.assertEqual(receipt.created_by, b)


class PaymentMigrationTests(TestCase):
    def test_old_settlements_get_a_payment(self):
        group = Group.objects.create(name='G')
        a, b = (Member.objects.create(group=group, name=n) for n in 'AB')
        entry = Receipt.objects.create(group=group, payer=a, total=10, is_settlement=True, created_by=b)
        entry.splits.create(member=b)
        bill = Receipt.objects.create(group=group, payer=a, total=5)
        import_module('api.migrations.0011_payments_for_old_settlements').add_payments(apps, None)
        entry.refresh_from_db()
        bill.refresh_from_db()
        self.assertIsNone(bill.payment)
        payment = entry.payment
        self.assertEqual((payment.payer, payment.receiver, payment.amount, payment.status),
                         (a, b, 10, 'confirmed'))


class PinMigrationTests(TestCase):
    def test_existing_pins_keep_working(self):
        group = Group.objects.create(name='G', pin='1234')
        admin = Member.objects.create(group=group, name='A', pin='1234', is_admin=True)
        added = Member.objects.create(group=group, name='B', pin='0000')
        import_module('api.migrations.0006_hash_existing_pins').hash_pins(apps, None)
        for row in (group, admin, added):
            row.refresh_from_db()
        self.assertNotEqual(admin.pin, '1234')
        self.assertTrue(group.pin_matches('1234'))
        self.assertTrue(admin.pin_matches('1234'))
        self.assertFalse(added.has_pin)
