import base64
import json
import os
import random
import tempfile
from datetime import timedelta
from unittest import mock

import http_ece
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from django.test import SimpleTestCase, override_settings
from django.utils import timezone

from . import push
from .ledger import bill_weights, split_pennies, to_pennies
from .models import (
    Activity, Budget, Category, Comment, Group, Invite, Member, PayDetails, Payment, PushSubscription, Receipt,
)
from .tests import ApiTestCase, png


class FeatureTestCase(ApiTestCase):
    def bill(self, client=None, payer=None, total='60', date='2026-11-10', split=None, **extra):
        response = self.add_expense(client, payer=payer, total=total, date=date, split=split, **extra)
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def refund(self, bill, total, client=None, **extra):
        return (client or self.ann).post(f"/api/receipts/{bill['id']}/refund/", {
            'total': total, 'payer': self.ann_id, 'date': '2026-11-20', **extra})

    def balances(self):
        return self.get('balances/')

    def debts_by_pair(self):
        return {(str(d['from']), str(d['to'])): d for d in self.get('debts/')}

    def pay(self, client, payer, receiver, amount, **extra):
        return client.post('/api/payments/', {'payer': payer, 'receiver': receiver, 'amount': amount, **extra})

    def rule(self, method, **values):
        response = self.ann.post(f'/api/groups/{self.group_id}/split_rule/', {
            'method': method, 'values': {getattr(self, f'{k}_id'): v for k, v in values.items()}}, format='json')
        self.assertEqual(response.status_code, 200, response.data)


class RefundTests(FeatureTestCase):
    def test_refund_lowers_what_people_owe(self):
        bill = self.bill()  # Ann paid
        self.assertEqual([s['amount'] for s in bill['splits']], [20, 20, 20])
        response = self.refund(bill, '30')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(str(response.data['refund_of']), bill['id'])
        self.assertEqual(self.balances(), {self.ann_id: 20, self.bob_id: -10, self.cat_id: -10})

    def test_full_refund_cancels_the_bill_to_the_penny(self):
        bill = self.bill(total='10')
        self.refund(bill, '10')
        self.assertEqual(set(self.balances().values()), {0})

    def test_someone_else_can_receive_the_refund(self):
        self.refund(self.bill(), '30', payer=self.bob_id)
        self.assertEqual(self.balances(), {self.ann_id: 50, self.bob_id: -40, self.cat_id: -10})

    def test_refunds_cannot_exceed_the_bill(self):
        bill = self.bill()
        self.assertEqual(self.refund(bill, '40').status_code, 201)
        self.assertEqual(self.refund(bill, '20.01').status_code, 400)
        self.assertEqual(self.refund(bill, '20').status_code, 201)
        url = f"/api/receipts/{bill['id']}/"
        self.assertEqual(self.ann.patch(url, {'total': '59.99'}).status_code, 400)
        self.assertEqual(self.ann.patch(url, {'total': '61'}).status_code, 200)

    def test_refund_follows_its_bill(self):
        bill = self.bill()
        refund = self.refund(bill, '30').data
        self.ann.patch(f"/api/receipts/{bill['id']}/", {'split_data': json.dumps(
            {'method': 'equal', 'values': {self.bob_id: 1}})})
        self.assertEqual(self.balances(), {self.ann_id: 30, self.bob_id: -30, self.cat_id: 0})
        bill2 = self.bill(date='2026-10-01')
        self.refund(bill2, '30', date='2026-10-02')
        self.rule('shares', ann=1, bob=1, cat=0)
        self.assertEqual(self.balances(), {self.ann_id: 45, self.bob_id: -45, self.cat_id: 0})
        self.assertEqual(self.ann.delete(f"/api/receipts/{bill['id']}/").status_code, 204)
        self.assertFalse(Receipt.objects.filter(pk=refund['id']).exists())

    def test_refund_in_a_settled_month_stays_put(self):
        bill = self.bill(date='2026-10-10')
        refund = self.refund(bill, '30', date='2026-11-20').data
        self.bill(date='2026-11-05')
        self.assertEqual(self.pay(self.ann, self.bob_id, self.ann_id, '25').status_code, 201)
        self.assertEqual(self.pay(self.ann, self.bob_id, self.ann_id, '1').status_code, 201)
        # October is settled too now, so use a custom edit, which is allowed there.
        self.ann.patch(f"/api/receipts/{bill['id']}/", {'split_data': json.dumps(
            {'method': 'equal', 'values': {self.cat_id: 1}})})
        members = {str(s.member_id) for s in Receipt.objects.get(pk=refund['id']).splits.all()}
        self.assertEqual(members, {self.ann_id, self.bob_id, self.cat_id})

    def test_what_cannot_be_refunded_or_edited(self):
        bill = self.bill()
        refund = self.refund(bill, '5').data
        self.assertEqual(self.refund(refund, '1').status_code, 400)
        self.assertEqual(self.ann.patch(f"/api/receipts/{refund['id']}/", {'total': '1'}).status_code, 400)
        self.assertEqual(self.bob.delete(f"/api/receipts/{refund['id']}/").status_code, 403)
        self.assertEqual(self.ann.delete(f"/api/receipts/{refund['id']}/").status_code, 204)
        self.pay(self.ann, self.bob_id, self.ann_id, '1')
        entry = Receipt.objects.get(is_settlement=True)
        self.assertEqual(self.refund({'id': entry.pk}, '1').status_code, 400)
        stranger, _ = self.create_group(name='Other')
        self.assertEqual(self.refund(bill, '1', client=stranger).status_code, 404)


class CombinedDebtTests(FeatureTestCase):
    def setUp(self):
        super().setUp()
        self.bill(total='20', split=[self.bob_id], date='2026-10-10')  # Bob owes Ann 20

    def ann_owes_bob(self, total):
        self.bill(self.bob, payer=self.bob_id, total=total, split=[self.ann_id], date='2026-11-10')

    def test_opposite_debts_show_as_one(self):
        self.ann_owes_bob('8')
        debts = self.debts_by_pair()
        self.assertEqual(list(debts), [(self.bob_id, self.ann_id)])
        debt = debts[self.bob_id, self.ann_id]
        self.assertEqual(debt['left'], 12)
        self.assertEqual([m['amount'] for m in debt['months']], [20, -8])

        self.assertEqual(self.pay(self.ann, self.bob_id, self.ann_id, '12.01').status_code, 409)
        payment = self.pay(self.ann, self.bob_id, self.ann_id, '12').data
        self.assertEqual(self.debts_by_pair(), {})
        for month in (10, 11):
            self.assertEqual(set(self.get('balances/', month=month, year=2026).values()), {0})
        self.ann.post(f"/api/payments/{payment['id']}/undo/")
        self.assertEqual(self.debts_by_pair()[self.bob_id, self.ann_id]['left'], 12)

    def test_part_payment(self):
        self.ann_owes_bob('8')
        self.pay(self.ann, self.bob_id, self.ann_id, '5')
        debt = self.debts_by_pair()[self.bob_id, self.ann_id]
        self.assertEqual((debt['left'], len(debt['months'])), (7, 1))

    def test_clear_debts_that_cancel_exactly(self):
        self.ann_owes_bob('20')
        (debt,) = self.debts_by_pair().values()
        self.assertEqual((debt['left'], len(debt['months'])), (0, 2))
        body = {'payer': self.bob_id, 'receiver': self.ann_id}
        self.assertEqual(self.cat.post('/api/payments/clear/', body).status_code, 403)
        response = self.bob.post('/api/payments/clear/', body)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['method'], 'offset')
        self.assertEqual(self.debts_by_pair(), {})
        self.assertEqual(self.bob.post('/api/payments/clear/', body).status_code, 409)
        url = f"/api/payments/{response.data['id']}/undo/"
        self.assertEqual(self.cat.post(url).status_code, 403)
        self.assertEqual(self.bob.post(url).status_code, 204)
        self.assertEqual(len(self.debts_by_pair()), 1)
        self.assertEqual(self.bob.get('/api/payments/').data, [])

    def test_clear_needs_an_exact_match(self):
        self.ann_owes_bob('8')
        body = {'payer': self.bob_id, 'receiver': self.ann_id}
        self.assertEqual(self.ann.post('/api/payments/clear/', body).status_code, 409)
        self.assertEqual(self.pay(self.ann, self.bob_id, self.ann_id, '1', method='offset').status_code, 400)


class DaysTests(FeatureTestCase):
    def dates(self, member_id, client=None, **dates):
        return (client or self.ann).post(f'/api/members/{member_id}/dates/', dates, format='json')

    def period_bill(self, method='group', values=None, days=None, total='61', **extra):
        split = {'method': method, 'period': {'start': '2026-12-01', 'end': '2026-12-31', 'days': days or {}}}
        if values:
            split['values'] = values
        return self.add_expense(total=total, date='2026-12-05', split_data=json.dumps(split), **extra)

    def owed(self, bill_id):
        receipt = Receipt.objects.get(pk=bill_id)
        return {str(m): p for m, p in split_pennies(to_pennies(receipt.total), bill_weights(receipt)).items()}

    def test_only_admins_set_dates(self):
        self.assertEqual(self.dates(self.bob_id, self.bob, moved_in='2026-12-16').status_code, 403)
        self.assertEqual(self.dates(self.bob_id, moved_in='2026-12-16', moved_out='2026-12-01').status_code, 400)
        data = self.dates(self.bob_id, moved_in='2026-12-16', moved_out=None).data
        self.assertEqual((data['moved_in'], data['moved_out']), ('2026-12-16', None))

    def test_new_bills_skip_people_who_were_not_there(self):
        self.dates(self.bob_id, moved_out='2026-11-30')
        self.assertEqual(len(self.bill(date='2026-11-30')['splits']), 3)
        later = self.bill(date='2026-12-01', split_data=json.dumps({'method': 'group'}))
        self.assertNotIn(self.bob_id, [str(s['member']) for s in later['splits']])

    def test_split_by_days(self):
        self.dates(self.bob_id, moved_in='2026-12-16')  # 16 of 31 days
        bill = self.period_bill(total='78').data
        self.assertEqual(self.owed(bill['id']), {self.ann_id: 3100, self.bob_id: 1600, self.cat_id: 3100})
        self.assertEqual((bill['period_start'], bill['period_end']), ('2026-12-01', '2026-12-31'))

    def test_days_can_be_changed_for_one_bill(self):
        bill = self.period_bill(total='72', days={self.cat_id: 10}).data
        self.assertEqual(self.owed(bill['id']), {self.ann_id: 3100, self.bob_id: 3100, self.cat_id: 1000})

    def test_half_the_time_is_half_the_usual_part(self):
        bill = self.period_bill('percent', {self.ann_id: 50, self.bob_id: None, self.cat_id: None},
                                {self.ann_id: 31, self.bob_id: 31, self.cat_id: 0}).data
        # Cat was away, so the rest is all Bob's. Cat stays on the bill, for editing it later.
        self.assertEqual(self.owed(bill['id']), {self.ann_id: 3050, self.bob_id: 3050})
        self.assertEqual(len(bill['splits']), 3)

    def test_group_rule_changes_keep_the_days(self):
        bill = self.period_bill(total='72', days={self.cat_id: 10}).data
        self.rule('shares', ann=1, bob=1, cat=2)
        self.assertEqual(self.owed(bill['id']), {self.ann_id: 2722, self.bob_id: 2722, self.cat_id: 1756})

    def test_bad_periods(self):
        ok = {self.ann_id: 1, self.bob_id: 1}
        for split in (
            {'method': 'exact', 'values': {self.ann_id: '61'}, 'period': {'start': '2026-12-01', 'end': '2026-12-31'}},
            {'method': 'equal', 'values': ok, 'period': {'start': '2026-12-31', 'end': '2026-12-01'}},
            {'method': 'equal', 'values': ok, 'period': {'start': '2020-01-01', 'end': '2026-12-01'}},
            {'method': 'equal', 'values': ok, 'period': {'start': 'x', 'end': '2026-12-01'}},
            {'method': 'equal', 'values': ok, 'period': 5},
            {'method': 'equal', 'values': ok,
             'period': {'start': '2026-12-01', 'end': '2026-12-31', 'days': {self.ann_id: 32}}},
            {'method': 'equal', 'values': ok,
             'period': {'start': '2026-12-01', 'end': '2026-12-31', 'days': {self.ann_id: 0, self.bob_id: 0}}},
        ):
            response = self.add_expense(total='61', split_data=json.dumps(split))
            self.assertEqual(response.status_code, 400, split)

    def test_editing_without_a_split_keeps_the_period(self):
        bill = self.period_bill(days={self.cat_id: 10}).data
        data = self.ann.patch(f"/api/receipts/{bill['id']}/", {'total': '72'}).data
        self.assertEqual(data['period_start'], '2026-12-01')
        data = self.ann.patch(f"/api/receipts/{bill['id']}/",
                              {'split_data': json.dumps({'method': 'group'})}).data
        self.assertIsNone(data['period_start'])


class LedgerPropertyTests(FeatureTestCase):
    def test_random_groups_always_balance(self):
        """Refunds, days and part payments together: balances sum to zero, and paying one
        debt leaves the others alone."""
        ids = [self.ann_id, self.bob_id, self.cat_id]
        clients = dict(zip(ids, (self.ann, self.bob, self.cat)))
        rng = random.Random(7)
        for _ in range(12):
            Payment.objects.all().delete()  # undone ones are still waiting
            Receipt.objects.all().delete()
            for _ in range(6):
                who = rng.sample(ids, rng.randint(1, 3))
                split = {'method': 'shares', 'values': {m: rng.randint(1, 4) for m in who}}
                if rng.random() < .5:
                    split['period'] = {'start': '2026-10-01', 'end': '2026-10-31',
                                       'days': {m: rng.randint(1, 31) for m in who}}
                bill = self.bill(payer=rng.choice(ids), total=f'{rng.randint(100, 9999) / 100:.2f}',
                                 date=f'2026-{rng.choice((9, 10, 11)):02}-10', split_data=json.dumps(split))
                if rng.random() < .4:
                    self.assertEqual(self.refund(bill, '1.00', payer=rng.choice(ids)).status_code, 201)
            before = self.balances()
            self.assertAlmostEqual(sum(before.values()), 0, places=6)
            debts = {k: round(d['left'], 2) for k, d in self.debts_by_pair().items() if d['left']}
            if not debts:
                continue
            (payer, receiver), left = rng.choice(sorted(debts.items()))
            amount = round(rng.randint(1, round(left * 100)) / 100, 2)
            payment = self.pay(clients[receiver], payer, receiver, f'{amount:.2f}')
            self.assertEqual(payment.status_code, 201, payment.data)
            debts[payer, receiver] = round(left - amount, 2)
            after = {k: round(d['left'], 2) for k, d in self.debts_by_pair().items() if d['left']}
            self.assertEqual(after, {k: v for k, v in debts.items() if v})
            self.ann.post(f"/api/payments/{payment.data['id']}/undo/")
            self.assertEqual(self.balances(), before)


class CommentTests(FeatureTestCase):
    def test_comments(self):
        bill = self.bill()
        url = f"/api/receipts/{bill['id']}/comments/"
        self.assertEqual(self.bob.post(url, {'text': '  '}).status_code, 400)
        comment = self.bob.post(url, {'text': 'Why was this 60?'})
        self.assertEqual(comment.status_code, 201, comment.data)
        self.assertEqual(comment.data['author_name'], 'Bob')
        self.assertEqual([c['text'] for c in self.cat.get(url).data], ['Why was this 60?'])
        self.assertEqual(self.get('')['receipts'][0]['comment_count'], 1)
        one = f"/api/comments/{comment.data['id']}/"
        self.assertEqual(self.cat.delete(one).status_code, 403)
        stranger, _ = self.create_group(name='Other')
        self.assertEqual(stranger.get(url).status_code, 404)
        self.assertEqual(stranger.delete(one).status_code, 404)
        self.assertEqual(self.ann.delete(one).status_code, 204)
        self.assertFalse(Comment.objects.exists())


class ActivityTests(FeatureTestCase):
    def texts(self, client=None):
        return [f"{a['member_name']} {a['text']}" for a in
                (client or self.ann).get(f'/api/groups/{self.group_id}/activity/').data['results']]

    def test_what_is_logged(self):
        bill = self.bill(description='Rent')
        url = f"/api/receipts/{bill['id']}/"
        self.ann.patch(url, {'total': '85', 'description': 'Rent'})
        self.ann.patch(url, {'total': '85'})  # nothing changed, so nothing is logged
        self.refund(bill, '5')
        payment = self.pay(self.bob, self.bob_id, self.ann_id, '10').data
        self.ann.post(f"/api/payments/{payment['id']}/confirm/")
        self.rule('shares', ann=1, bob=1, cat=2)
        self.ann.delete(url)
        self.assertEqual(self.texts()[::-1][2:], [
            'Ann added “Rent” for £60.00',
            'Ann changed “Rent”: amount £60.00 to £85.00',
            'Ann added a £5.00 refund for “Rent”',
            'Bob recorded paying Ann £10.00',
            'Ann confirmed £10.00 from Bob to Ann',
            'Ann changed how bills are split',
            'Ann deleted “Rent” for £85.00',
        ])
        self.assertEqual(self.texts(self.bob), self.texts())

    def test_private_things_stay_out(self):
        self.ann.put('/api/budgets/', {'scope': 'me', 'category': None, 'amount': '77'}, format='json')
        with override_settings(ENABLE_PAY_DETAILS=True):
            self.ann.put('/api/members/pay_details/', PayDetailsTests.DETAILS)
        self.ann.post('/api/members/change_pin/', {'current_pin': '1111', 'new_pin': '4321'})
        text = ' '.join(self.texts())
        for secret in ('77', '12345678', '4321', '112233'):
            self.assertNotIn(secret, text)
        self.assertIn('Ann updated their payment details', text)

    def test_paging_removed_members_and_other_groups(self):
        group = Group.objects.get(pk=self.group_id)
        dan = Member.objects.create(group=group, name='Dan')
        Activity.objects.bulk_create(Activity(group=group, member=dan, member_name='Dan', text=f'did {i}')
                                     for i in range(60))
        dan.delete()
        url = f'/api/groups/{self.group_id}/activity/'
        first = self.ann.get(url).data
        self.assertEqual((len(first['results']), first['results'][0]['text']), (50, 'did 59'))
        self.assertEqual(first['results'][0]['member_name'], 'Dan')
        second = self.ann.get(url, {'before': first['next']}).data
        self.assertEqual(second['results'][0]['text'], 'did 9')
        self.assertIsNone(second['next'])
        stranger, _ = self.create_group(name='Other')
        self.assertEqual(stranger.get(url).status_code, 404)


class CategoryTests(FeatureTestCase):
    def test_categories(self):
        names = [c['name'] for c in self.get('')['categories']]
        self.assertEqual(names, ['Rent', 'Food', 'Bills', 'Travel', 'Home', 'Fun', 'Other'])
        self.assertEqual(self.bob.post('/api/categories/', {'name': 'Pets'}).status_code, 403)
        self.assertEqual(self.ann.post('/api/categories/', {'name': 'food'}).status_code, 400)
        pets = self.ann.post('/api/categories/', {'name': 'Pets'}).data
        bill = self.bill(category=pets['id'])
        self.assertEqual(bill['category'], pets['id'])
        refund = self.refund(bill, '5').data
        self.assertEqual(refund['category'], pets['id'])
        url = f"/api/categories/{pets['id']}/"
        self.assertEqual(self.ann.patch(url, {'name': 'Cats'}).data['name'], 'Cats')
        self.assertEqual(self.ann.patch(url, {'name': 'CATS'}).status_code, 200)
        self.assertEqual(self.bob.delete(url).status_code, 403)
        self.assertEqual(self.ann.delete(url).status_code, 204)
        self.assertIsNone(Receipt.objects.get(pk=bill['id']).category)

    def test_other_groups_categories(self):
        stranger, data = self.create_group(name='Other')
        theirs = data['group']['categories'][0]['id']
        self.assertEqual(self.add_expense(category=theirs).status_code, 400)
        self.assertEqual(self.ann.delete(f'/api/categories/{theirs}/').status_code, 404)

    def test_clearing_a_category(self):
        food = Category.objects.get(group_id=self.group_id, name='Food')
        bill = self.bill(category=food.pk)
        self.assertIsNone(self.ann.patch(f"/api/receipts/{bill['id']}/", {'category': ''}).data['category'])


class BudgetTests(FeatureTestCase):
    def put(self, client, scope, amount, category=None):
        return client.put('/api/budgets/', {'scope': scope, 'amount': amount, 'category': category}, format='json')

    def test_budgets(self):
        food = Category.objects.get(group_id=self.group_id, name='Food').pk
        self.assertEqual(self.put(self.bob, 'group', '300').status_code, 403)
        self.assertEqual(self.put(self.ann, 'group', '300', food).status_code, 200)
        self.assertEqual(self.put(self.ann, 'group', '350', food).status_code, 200)
        self.assertEqual(self.put(self.bob, 'me', '90').status_code, 200)
        self.assertEqual(self.put(self.ann, 'group', '-1').status_code, 400)
        self.assertEqual(self.put(self.ann, 'all', '1').status_code, 400)
        self.assertEqual([(b['scope'], b['category'], b['amount']) for b in self.bob.get('/api/budgets/').data],
                         [('group', food, 350), ('me', None, 90)])
        # Nobody else sees Bob's own budget, not even an admin.
        self.assertEqual(len(self.ann.get('/api/budgets/').data), 1)
        self.put(self.ann, 'group', None, food)
        self.assertEqual(Budget.objects.count(), 1)
        _, data = self.create_group(name='Other')
        self.assertEqual(self.put(self.ann, 'group', '1', data['group']['categories'][0]['id']).status_code, 400)


class InviteTests(FeatureTestCase):
    def invite(self, client=None):
        return (client or self.ann).post(f'/api/groups/{self.group_id}/invite/')

    def use(self, token, **data):
        return self.anon.post('/api/groups/join/', {'group_id': self.group_id, 'invite': token, **data})

    def test_join_with_a_link(self):
        self.assertEqual(self.invite(self.bob).status_code, 403)
        token = self.invite().data['token']
        self.assertNotIn(token, Invite.objects.get().token_hash)
        found = self.anon.post('/api/groups/invited/', {'token': token})
        self.assertEqual((found.status_code, str(found.data['id'])), (200, self.group_id))
        self.assertEqual(self.use(token, name='Dan', pin='4444').status_code, 200)
        self.ann.post('/api/members/', {'name': 'Eve'})
        eve = Member.objects.get(name='Eve')
        self.assertEqual(self.use(token, member_id=eve.pk, pin='5555').status_code, 200)

    def test_a_link_never_opens_an_account_with_a_pin(self):
        token = self.invite().data['token']
        self.assertEqual(self.use(token, member_id=self.bob_id, pin='0000').status_code, 400)
        self.assertTrue(Member.objects.get(pk=self.bob_id).pin_matches('2222'))

    def test_links_that_do_not_work(self):
        old = self.invite().data['token']
        new = self.invite().data['token']
        self.assertEqual(self.use(old, name='Dan', pin='4444').status_code, 400)
        stranger, data = self.create_group(name='Other')
        other = self.anon.post('/api/groups/join/', {
            'group_id': data['group']['id'], 'invite': new, 'name': 'Dan', 'pin': '4444'})
        self.assertEqual(other.status_code, 400)
        Invite.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.use(new, name='Dan', pin='4444').status_code, 400)
        self.assertEqual(self.anon.post('/api/groups/invited/', {'token': new}).status_code, 404)
        token = self.invite().data['token']
        url = f'/api/groups/{self.group_id}/invite/'
        self.assertIsNotNone(self.ann.get(url).data['expires_at'])
        self.assertEqual(self.bob.delete(url).status_code, 403)
        self.assertEqual(self.ann.delete(url).status_code, 204)
        self.assertEqual(self.use(token, name='Dan', pin='4444').status_code, 400)
        self.assertIsNone(self.ann.get(url).data['expires_at'])


@override_settings(ENABLE_PAY_DETAILS=True)
class PayDetailsTests(FeatureTestCase):
    # Made up. 11-22-33 is not a real sort code.
    DETAILS = {'account_name': 'A Test', 'sort_code': '11-22-33', 'account_number': '12345678',
               'link': 'https://example.com/ann'}
    MINE = '/api/members/pay_details/'

    def test_only_people_who_owe_them_see_details(self):
        self.assertEqual(self.ann.put(self.MINE, self.DETAILS).status_code, 200)
        self.assertEqual(self.ann.get(self.MINE).data['sort_code'], '112233')
        url = f'/api/members/{self.ann_id}/pay_details/'
        self.bill(split=[self.bob_id])
        self.assertEqual(self.bob.get(url).data['account_number'], '12345678')
        self.assertEqual(self.cat.get(url).status_code, 403)
        stranger, _ = self.create_group(name='Other')
        self.assertEqual(stranger.get(url).status_code, 404)
        self.pay(self.ann, self.bob_id, self.ann_id, '60')
        self.assertEqual(self.bob.get(url).status_code, 403)
        self.assertNotIn('12345678', json.dumps(self.get(''), default=str))

    def test_validation_and_removal(self):
        for bad in ({'sort_code': '12'}, {'account_number': 'abc'}, {'link': 'javascript:alert(1)'},
                    {'link': 'http://example.com'}):
            self.assertEqual(self.ann.put(self.MINE, {**self.DETAILS, **bad}).status_code, 400, bad)
        self.ann.put(self.MINE, self.DETAILS)
        blank = dict.fromkeys(self.DETAILS, '')
        self.assertEqual(self.ann.put(self.MINE, blank).status_code, 200)
        self.assertFalse(PayDetails.objects.exists())

    @override_settings(ENABLE_PAY_DETAILS=False)
    def test_switched_off(self):
        self.assertEqual(self.ann.put(self.MINE, self.DETAILS).status_code, 404)
        self.assertEqual(self.ann.get(f'/api/members/{self.bob_id}/pay_details/').status_code, 404)
        self.assertFalse(self.get('')['features']['pay_details'])


class PushTests(FeatureTestCase):
    ENDPOINT = 'https://fcm.googleapis.com/fcm/send/'

    def subscribe(self, client, name, **prefs):
        response = client.put('/api/push/', {'subscription': {
            'endpoint': self.ENDPOINT + name, 'keys': {'p256dh': 'k', 'auth': 'a'}}, **prefs}, format='json')
        self.assertEqual(response.status_code, 200, response.data)

    def sent(self, action):
        """[(who, body)] for the notifications an action sends."""
        with mock.patch.object(push, 'send_all') as send, self.captureOnCommitCallbacks(execute=True):
            action()
        return sorted((s['endpoint'].removeprefix(self.ENDPOINT), call.args[1]['body'])
                      for call in send.call_args_list for s in call.args[0])

    def setUp(self):
        super().setUp()
        for client, name in ((self.ann, 'ann'), (self.bob, 'bob'), (self.cat, 'cat')):
            self.subscribe(client, name)

    def test_who_is_told_what(self):
        made = {}
        self.assertEqual(
            self.sent(lambda: made.update(bill=self.bill(self.ann, split=[self.ann_id, self.bob_id],
                                                         description='Rent'))),
            [('bob', 'Ann added “Rent” for £60.00. Your part is £30.00.')])
        self.assertEqual(
            self.sent(lambda: made.update(payment=self.pay(self.bob, self.bob_id, self.ann_id, '10').data)),
            [('ann', 'Bob says they paid you £10.00. Did it arrive?')])
        self.assertEqual(
            self.sent(lambda: self.ann.post(f"/api/payments/{made['payment']['id']}/confirm/")),
            [('bob', 'Ann confirmed your payment of £10.00.')])
        url = f"/api/receipts/{made['bill']['id']}/comments/"
        self.assertEqual(self.sent(lambda: self.cat.post(url, {'text': 'Hm?'})),
                         [('ann', 'Cat on “Rent”: Hm?')])
        self.assertEqual([w for w, _ in self.sent(lambda: self.ann.post(url, {'text': 'Yes'}))], ['cat'])

    def test_not_received(self):
        self.bill(split=[self.bob_id])
        payment = self.pay(self.bob, self.bob_id, self.ann_id, '10').data
        self.assertEqual(self.sent(lambda: self.ann.post(f"/api/payments/{payment['id']}/reject/")),
                         [('bob', 'Ann marked your payment of £10.00 as not received.')])

    def test_switches_and_logging_out(self):
        self.subscribe(self.bob, 'bob', bills=False)
        self.assertEqual([w for w, _ in self.sent(lambda: self.bill(self.ann))], ['cat'])
        self.assertFalse(self.bob.get('/api/push/').data['subscription']['bills'])
        self.cat.post('/api/groups/logout/')
        self.assertEqual(self.sent(lambda: self.bill(self.ann)), [])
        self.bob.delete('/api/push/')
        self.assertEqual(PushSubscription.objects.count(), 1)

    def test_same_phone_new_account(self):
        self.subscribe(self.cat, 'bob')
        self.assertEqual([w for w, _ in self.sent(lambda: self.bill(self.ann, split=[self.bob_id]))], [])
        self.assertEqual([w for w, _ in self.sent(lambda: self.bill(self.ann, split=[self.cat_id]))], ['bob'])

    def test_only_real_push_services(self):
        for url in ('http://fcm.googleapis.com/x', 'https://localhost/x', 'https://evil.com/fcm.googleapis.com',
                    'https://fcm.googleapis.com.evil.com/x', 'https://fcm.googleapis.com@evil.com/',
                    'https://fcm.googleapis.com:8443/x', 'nonsense'):
            response = self.ann.put('/api/push/', {'subscription': {
                'endpoint': url, 'keys': {'p256dh': 'k', 'auth': 'a'}}}, format='json')
            self.assertEqual(response.status_code, 400, url)


class PushSendingTests(FeatureTestCase):
    """Everything up to the network: the message is encrypted for the phone and signed by us."""

    def send(self, status):
        phone = ec.generate_private_key(ec.SECP256R1())
        secret = os.urandom(16)
        encode = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
        point = phone.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        self.ann.put('/api/push/', {'subscription': {
            'endpoint': PushTests.ENDPOINT + 'x', 'keys': {'p256dh': encode(point), 'auth': encode(secret)}}},
            format='json')
        with tempfile.TemporaryDirectory() as folder, \
                override_settings(VAPID_KEY_FILE=os.path.join(folder, 'key.pem')), \
                mock.patch('requests.post') as post, mock.patch.object(push.connection, 'close'):
            push.public_key.cache_clear()
            post.return_value = mock.Mock(status_code=status, text='', reason='')
            row = PushSubscription.objects.values('endpoint', 'p256dh', 'auth').get()
            push._send(row, json.dumps({'body': 'Hello £5'}))
        push.public_key.cache_clear()
        return phone, secret, post

    def test_the_phone_can_read_it(self):
        phone, secret, post = self.send(201)
        body = post.call_args.kwargs['data']
        self.assertNotIn(b'Hello', body)
        text = http_ece.decrypt(body, private_key=phone, auth_secret=secret, version='aes128gcm')
        self.assertEqual(json.loads(text)['body'], 'Hello £5')
        self.assertIn('vapid', post.call_args.kwargs['headers']['authorization'])
        self.assertEqual(post.call_args.kwargs['timeout'], push.TIMEOUT)

    def test_phones_that_are_gone_are_forgotten(self):
        self.send(410)
        self.assertFalse(PushSubscription.objects.exists())

    def test_other_failures_keep_the_phone(self):
        with self.assertLogs('api.push', 'WARNING'):
            self.send(500)
        self.assertTrue(PushSubscription.objects.exists())


class PushHostTests(SimpleTestCase):
    def test_known_services(self):
        for url in ('https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x',
                    'https://updates.push.services.mozilla.com/wpush/v2/x',
                    'https://wns2-par02p.notify.windows.com/w/?token=x'):
            self.assertTrue(push.is_push_service(url), url)
