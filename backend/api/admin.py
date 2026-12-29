from django.contrib import admin

from .models import Activity, Category, Group, Member, Payment, Receipt, ReceiptSplit

PIN_FIELDS = ('pin', 'failed_attempts')


@admin.register(Group)
class GroupAdmin(admin.ModelAdmin):
    list_display = ('name', 'public_id', 'postcode', 'created_at')
    search_fields = ('name', 'public_id', 'postcode')
    exclude = PIN_FIELDS


@admin.register(Member)
class MemberAdmin(admin.ModelAdmin):
    list_display = ('name', 'group', 'is_admin', 'joined_at')
    search_fields = ('name', 'group__name')
    exclude = PIN_FIELDS


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ('payer', 'receiver', 'amount', 'status', 'paid_on', 'group')
    list_filter = ('status', 'method')


@admin.register(Category)
class CategoryAdmin(admin.ModelAdmin):
    list_display = ('name', 'group')


@admin.register(Activity)
class ActivityAdmin(admin.ModelAdmin):
    list_display = ('created_at', 'member_name', 'text', 'group')

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


class ReceiptSplitInline(admin.TabularInline):
    model = ReceiptSplit
    extra = 0


@admin.register(Receipt)
class ReceiptAdmin(admin.ModelAdmin):
    list_display = ('description', 'total', 'payer', 'group', 'date', 'is_settlement')
    list_filter = ('is_settlement', 'date')
    inlines = [ReceiptSplitInline]
